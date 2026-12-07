package service

import (
	"context"
	"encoding/json"
	"net"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/mhsanaei/3x-ui/v3/internal/agentproto"
	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/logger"
	"github.com/mhsanaei/3x-ui/v3/internal/util/common"
	"github.com/mhsanaei/3x-ui/v3/internal/util/netsafe"
	"github.com/mhsanaei/3x-ui/v3/internal/web/agenthub"
	"github.com/mhsanaei/3x-ui/v3/internal/web/websocket"
	"github.com/mhsanaei/3x-ui/v3/internal/xray"
)

type ForwardService struct{}

type ForwardListFilter struct {
	NodeID        int
	RelayNodeID   int
	LandingNodeID int
}

type ForwardFormInput struct {
	RelayNodeID     int    `json:"relayNodeId" form:"relayNodeId" example:"2"`
	ListenPort      int    `json:"listenPort" form:"listenPort" example:"30012"`
	Network         string `json:"network" form:"network" example:"tcp,udp"`
	TargetInboundID *int   `json:"targetInboundId,omitempty" form:"targetInboundId"`
	TargetHost      string `json:"targetHost" form:"targetHost" example:"jp1.example.com"`
	TargetPort      int    `json:"targetPort" form:"targetPort" example:"443"`
	Remark          string `json:"remark" form:"remark" example:"专线转发"`
	ClientID        *int   `json:"clientId,omitempty" form:"clientId"`
	TotalBytes      int64  `json:"totalBytes" form:"totalBytes"`
	ExpiryTime      int64  `json:"expiryTime" form:"expiryTime"`
	Enable          *bool  `json:"enable,omitempty" form:"enable"`
}

type ForwardShareLink struct {
	ClientID    int    `json:"clientId" example:"1"`
	ClientEmail string `json:"clientEmail" example:"alice@example.com"`
	Remark      string `json:"remark" example:"RFC → JP-20"`
	Link        string `json:"link" example:"vless://..."`
}

type ForwardBulkSkip struct {
	Id     int    `json:"id" example:"1"`
	Reason string `json:"reason" example:"端口冲突"`
}

type ForwardBulkInput struct {
	Ids               []int  `json:"ids"`
	Action            string `json:"action" example:"renew"`
	AddDays           int    `json:"addDays,omitempty"`
	AddBytes          int64  `json:"addBytes,omitempty"`
	TargetRelayNodeID int    `json:"targetRelayNodeId,omitempty"`
	AutoReassignPort  bool   `json:"autoReassignPort,omitempty"`
}

type ForwardBulkResult struct {
	Updated int               `json:"updated" example:"3"`
	Skipped []ForwardBulkSkip `json:"skipped"`
}

func normalizeForwardNetwork(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "tcp":
		return "tcp"
	case "udp":
		return "udp"
	case "tcp,udp", "udp,tcp", "both", "":
		return "tcp,udp"
	default:
		return "tcp,udp"
	}
}

func normalizeForwardTargetHost(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", common.NewError("目标地址不能为空")
	}
	if strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]") {
		ip := net.ParseIP(trimmed[1 : len(trimmed)-1])
		if ip == nil {
			return "", common.NewError("无效的 IPv6 目标地址")
		}
		return ip.String(), nil
	}
	if ip := net.ParseIP(trimmed); ip != nil {
		return ip.String(), nil
	}
	norm, err := netsafe.NormalizeHost(trimmed)
	if err != nil {
		return "", common.NewError("目标地址格式无效: ", err.Error())
	}
	return norm, nil
}

func resolveInboundTargetEndpoint(ib *model.Inbound, landingNode *model.Node, relayNodeID int) (string, int, error) {
	if ib == nil {
		return "", 0, common.NewError("目标入站不存在")
	}
	if ib.Port < 1 || ib.Port > 65535 {
		return "", 0, common.NewError("目标入站端口无效")
	}
	var host string
	if ib.ShareAddrStrategy == "custom" && strings.TrimSpace(ib.ShareAddr) != "" {
		host = strings.TrimSpace(ib.ShareAddr)
	}
	if host == "" && landingNode != nil {
		host = landingNode.EffectivePublicHost()
	}
	if host == "" && landingNode != nil && landingNode.Id == relayNodeID {
		host = "127.0.0.1"
	}
	if host == "" && !isAnyListen(strings.TrimSpace(ib.Listen)) {
		host = strings.TrimSpace(ib.Listen)
	}
	if host == "" {
		return "", 0, common.NewError("落地节点尚未配置对外连接地址（PublicHost / Address），请先完善落地节点信息或手动填写目标地址")
	}
	normHost, err := normalizeForwardTargetHost(host)
	if err != nil {
		return "", 0, err
	}
	return normHost, ib.Port, nil
}

func shouldAutoDisableForward(totalBytes int64, up int64, down int64, expiryTime int64, nowMs int64) bool {
	if totalBytes > 0 && up+down >= totalBytes {
		return true
	}
	if expiryTime > 0 && expiryTime <= nowMs {
		return true
	}
	return false
}

func parseForwardIDFromTag(tag string) (int, bool) {
	suffix, ok := strings.CutPrefix(tag, "fwd-")
	if !ok || suffix == "" {
		return 0, false
	}
	id, err := strconv.Atoi(suffix)
	if err != nil || id <= 0 {
		return 0, false
	}
	return id, true
}

func (s *ForwardService) List(filter ForwardListFilter) ([]*model.Forward, error) {
	db := database.GetDB()
	var rows []*model.Forward
	q := db.Model(&model.Forward{})
	if filter.RelayNodeID > 0 {
		q = q.Where("relay_node_id = ?", filter.RelayNodeID)
	}
	if err := q.Order("id DESC").Find(&rows).Error; err != nil {
		return nil, err
	}
	if err := s.enrichForwards(db, rows); err != nil {
		return nil, err
	}
	if filter.LandingNodeID > 0 {
		filtered := make([]*model.Forward, 0, len(rows))
		for _, f := range rows {
			if f.LandingNodeID == filter.LandingNodeID {
				filtered = append(filtered, f)
			}
		}
		rows = filtered
	}
	if filter.NodeID > 0 {
		filtered := make([]*model.Forward, 0, len(rows))
		for _, f := range rows {
			if f.RelayNodeID == filter.NodeID || f.LandingNodeID == filter.NodeID {
				filtered = append(filtered, f)
			}
		}
		rows = filtered
	}
	if rows == nil {
		rows = []*model.Forward{}
	}
	return rows, nil
}

func (s *ForwardService) GetByID(id int) (*model.Forward, error) {
	db := database.GetDB()
	var row model.Forward
	if err := db.Where("id = ?", id).First(&row).Error; err != nil {
		return nil, err
	}
	list := []*model.Forward{&row}
	if err := s.enrichForwards(db, list); err != nil {
		return nil, err
	}
	return &row, nil
}

func (s *ForwardService) enrichForwards(db *gorm.DB, rows []*model.Forward) error {
	if len(rows) == 0 {
		return nil
	}
	nodeIDSet := make(map[int]struct{})
	inboundIDSet := make(map[int]struct{})
	clientIDSet := make(map[int]struct{})
	for _, r := range rows {
		if r.RelayNodeID > 0 {
			nodeIDSet[r.RelayNodeID] = struct{}{}
		}
		if r.TargetInboundID != nil && *r.TargetInboundID > 0 {
			inboundIDSet[*r.TargetInboundID] = struct{}{}
		}
		if r.ClientID != nil && *r.ClientID > 0 {
			clientIDSet[*r.ClientID] = struct{}{}
		}
	}

	inboundsByID := make(map[int]*model.Inbound, len(inboundIDSet))
	if len(inboundIDSet) > 0 {
		ids := make([]int, 0, len(inboundIDSet))
		for id := range inboundIDSet {
			ids = append(ids, id)
		}
		var inbounds []model.Inbound
		if err := db.Select("id", "remark", "tag", "protocol", "port", "node_id").Where("id IN ?", ids).Find(&inbounds).Error; err == nil {
			localID := database.LocalNodeID()
			for i := range inbounds {
				ib := &inbounds[i]
				inboundsByID[ib.Id] = ib
				nid := localID
				if ib.NodeID != nil && *ib.NodeID > 0 {
					nid = *ib.NodeID
				}
				if nid > 0 {
					nodeIDSet[nid] = struct{}{}
				}
			}
		}
	}

	nodesByID := make(map[int]*model.Node, len(nodeIDSet))
	if len(nodeIDSet) > 0 {
		ids := make([]int, 0, len(nodeIDSet))
		for id := range nodeIDSet {
			ids = append(ids, id)
		}
		var nodes []model.Node
		if err := db.Where("id IN ?", ids).Find(&nodes).Error; err == nil {
			for i := range nodes {
				nodesByID[nodes[i].Id] = &nodes[i]
			}
		}
	}

	clientsByID := make(map[int]string, len(clientIDSet))
	if len(clientIDSet) > 0 {
		ids := make([]int, 0, len(clientIDSet))
		for id := range clientIDSet {
			ids = append(ids, id)
		}
		var clients []model.ClientRecord
		if err := db.Select("id", "email").Where("id IN ?", ids).Find(&clients).Error; err == nil {
			for _, c := range clients {
				clientsByID[c.Id] = c.Email
			}
		}
	}

	probesByFwd := SnapshotForwardProbes()
	liveUpByFwd, liveDownByFwd := snapshotForwardLiveSpeeds()
	localID := database.LocalNodeID()

	for _, r := range rows {
		r.Tag = r.InboundTag()
		r.LiveUp = liveUpByFwd[r.Id]
		r.LiveDown = liveDownByFwd[r.Id]
		if snap, ok := probesByFwd[r.Id]; ok {
			r.LatencyMs = snap.LatencyMs
			r.LossPct = snap.LossPct
			r.ConsecutiveFails = snap.ConsecutiveFails
			r.ProbeSamples = snap.ProbeSamples
		} else {
			r.ProbeSamples = []model.ForwardProbeSample{}
		}

		if relay := nodesByID[r.RelayNodeID]; relay != nil {
			r.RelayNodeName = relay.Name
			r.RelayCountryCode = relay.CountryCode
			r.RelayPublicHost = relay.EffectivePublicHost()
		}
		if r.TargetInboundID != nil && *r.TargetInboundID > 0 {
			if ib := inboundsByID[*r.TargetInboundID]; ib != nil {
				r.TargetInboundRemark = ib.Remark
				if r.TargetInboundRemark == "" {
					r.TargetInboundRemark = ib.Tag
				}
				r.TargetInboundProtocol = string(ib.Protocol)
				nid := localID
				if ib.NodeID != nil && *ib.NodeID > 0 {
					nid = *ib.NodeID
				}
				r.LandingNodeID = nid
				if landing := nodesByID[nid]; landing != nil {
					r.LandingNodeName = landing.Name
					r.LandingCountryCode = landing.CountryCode
				}
			}
		}
		if r.ClientID != nil && *r.ClientID > 0 {
			r.ClientEmail = clientsByID[*r.ClientID]
		}
	}
	return nil
}

func (s *ForwardService) prepareForwardFields(in ForwardFormInput, existing *model.Forward, ignoreForwardID int) (*model.Forward, error) {
	db := database.GetDB()
	if in.RelayNodeID <= 0 {
		return nil, common.NewError("请选择中转节点")
	}
	var relayNode model.Node
	if err := db.Where("id = ?", in.RelayNodeID).First(&relayNode).Error; err != nil {
		return nil, common.NewError("中转节点不存在")
	}

	network := normalizeForwardNetwork(in.Network)
	var targetInboundID *int
	targetHost := strings.TrimSpace(in.TargetHost)
	targetPort := in.TargetPort

	if in.TargetInboundID != nil && *in.TargetInboundID > 0 {
		ibID := *in.TargetInboundID
		targetInboundID = &ibID
		var ib model.Inbound
		if err := db.Where("id = ?", ibID).First(&ib).Error; err != nil {
			return nil, common.NewError("目标落地入站不存在")
		}
		var landingNode *model.Node
		landingID := database.LocalNodeID()
		if ib.NodeID != nil && *ib.NodeID > 0 {
			landingID = *ib.NodeID
		}
		if landingID > 0 {
			var ln model.Node
			if err := db.Where("id = ?", landingID).First(&ln).Error; err == nil {
				landingNode = &ln
			}
		}
		autoHost, autoPort, epErr := resolveInboundTargetEndpoint(&ib, landingNode, in.RelayNodeID)
		if targetHost == "" {
			if epErr != nil {
				return nil, epErr
			}
			targetHost = autoHost
		} else {
			normHost, hErr := normalizeForwardTargetHost(targetHost)
			if hErr != nil {
				return nil, hErr
			}
			targetHost = normHost
		}
		if targetPort <= 0 {
			targetPort = autoPort
		}
	} else {
		normHost, hErr := normalizeForwardTargetHost(targetHost)
		if hErr != nil {
			return nil, hErr
		}
		targetHost = normHost
	}

	if targetPort < 1 || targetPort > 65535 {
		return nil, common.NewError("目标端口必须在 1–65535 之间")
	}

	var clientID *int
	if in.ClientID != nil && *in.ClientID > 0 {
		cid := *in.ClientID
		var cnt int64
		if err := db.Model(&model.ClientRecord{}).Where("id = ?", cid).Count(&cnt).Error; err != nil {
			return nil, err
		}
		if cnt == 0 {
			return nil, common.NewError("所选归属用户不存在")
		}
		clientID = &cid
	}

	listenPort := in.ListenPort
	if listenPort <= 0 {
		allocated, allocErr := allocateForwardListenPort(in.RelayNodeID, network)
		if allocErr != nil {
			return nil, allocErr
		}
		listenPort = allocated
	} else {
		if listenPort < 1 || listenPort > 65535 {
			return nil, common.NewError("监听端口必须在 1–65535 之间")
		}
		conflict, cErr := checkForwardPortConflict(in.RelayNodeID, listenPort, network, ignoreForwardID)
		if cErr != nil {
			return nil, cErr
		}
		if conflict != nil {
			return nil, common.NewError(conflict.String())
		}
	}

	if targetInboundID != nil {
		var ib model.Inbound
		if db.Select("id", "port", "node_id").Where("id = ?", *targetInboundID).First(&ib).Error == nil {
			ibNodeID := database.LocalNodeID()
			if ib.NodeID != nil && *ib.NodeID > 0 {
				ibNodeID = *ib.NodeID
			}
			if ibNodeID == in.RelayNodeID && listenPort == ib.Port {
				return nil, common.NewError("中转监听端口不能与本节点目标入站端口相同")
			}
		}
	}

	enable := true
	if existing != nil {
		enable = existing.Enable
	}
	if in.Enable != nil {
		enable = *in.Enable
	}
	totalBytes := max(int64(0), in.TotalBytes)
	expiryTime := max(int64(0), in.ExpiryTime)

	var up, down int64
	if existing != nil {
		up = existing.Up
		down = existing.Down
	}
	autoDisabled := shouldAutoDisableForward(totalBytes, up, down, expiryTime, time.Now().UnixMilli())

	out := &model.Forward{
		RelayNodeID:     in.RelayNodeID,
		ListenPort:      listenPort,
		Network:         network,
		TargetInboundID: targetInboundID,
		TargetHost:      targetHost,
		TargetPort:      targetPort,
		Remark:          strings.TrimSpace(in.Remark),
		ClientID:        clientID,
		TotalBytes:      totalBytes,
		ExpiryTime:      expiryTime,
		Up:              up,
		Down:            down,
		Enable:          enable,
		AutoDisabled:    autoDisabled,
	}
	if existing != nil {
		out.Id = existing.Id
		out.CreatedAt = existing.CreatedAt
	}
	return out, nil
}

func (s *ForwardService) Create(ctx context.Context, in ForwardFormInput) (*model.Forward, error) {
	prepared, err := s.prepareForwardFields(in, nil, 0)
	if err != nil {
		return nil, err
	}
	db := database.GetDB()
	nodeSvc := &NodeService{}
	if err := db.Transaction(func(tx *gorm.DB) error {
		if createErr := tx.Create(prepared).Error; createErr != nil {
			return createErr
		}
		return nodeSvc.MarkNodeDirtyTx(tx, prepared.RelayNodeID)
	}); err != nil {
		return nil, err
	}

	if prepared.IsActive() {
		s.applyRelayInboundUpsert(ctx, prepared.RelayNodeID, prepared)
	} else {
		s.syncRelayProbesOnly(ctx, prepared.RelayNodeID)
	}

	created, err := s.GetByID(prepared.Id)
	if err != nil {
		return nil, err
	}
	s.BroadcastForwardsIfConnected()
	nodeSvc.BroadcastNodesIfConnected()
	return created, nil
}

func (s *ForwardService) Update(ctx context.Context, id int, in ForwardFormInput) (*model.Forward, error) {
	db := database.GetDB()
	var existing model.Forward
	if err := db.Where("id = ?", id).First(&existing).Error; err != nil {
		return nil, err
	}
	ignoreID := 0
	if in.RelayNodeID == existing.RelayNodeID {
		ignoreID = id
	}
	prepared, err := s.prepareForwardFields(in, &existing, ignoreID)
	if err != nil {
		return nil, err
	}

	oldRelayNodeID := existing.RelayNodeID
	wasActive := existing.IsActive()
	nodeSvc := &NodeService{}

	if err := db.Transaction(func(tx *gorm.DB) error {
		updates := map[string]any{
			"relay_node_id":     prepared.RelayNodeID,
			"listen_port":       prepared.ListenPort,
			"network":           prepared.Network,
			"target_inbound_id": prepared.TargetInboundID,
			"target_host":       prepared.TargetHost,
			"target_port":       prepared.TargetPort,
			"remark":            prepared.Remark,
			"client_id":         prepared.ClientID,
			"total_bytes":       prepared.TotalBytes,
			"expiry_time":       prepared.ExpiryTime,
			"enable":            prepared.Enable,
			"auto_disabled":     prepared.AutoDisabled,
			"updated_at":        time.Now().UnixMilli(),
		}
		if uErr := tx.Model(&model.Forward{}).Where("id = ?", id).Updates(updates).Error; uErr != nil {
			return uErr
		}
		if oldRelayNodeID != prepared.RelayNodeID {
			if mErr := nodeSvc.MarkNodeDirtyTx(tx, oldRelayNodeID); mErr != nil {
				return mErr
			}
		}
		return nodeSvc.MarkNodeDirtyTx(tx, prepared.RelayNodeID)
	}); err != nil {
		return nil, err
	}

	if oldRelayNodeID != prepared.RelayNodeID {
		ClearForwardProbeHistory(id)
		if wasActive {
			s.applyRelayInboundDelete(ctx, oldRelayNodeID, existing.InboundTag())
		} else {
			s.syncRelayProbesOnly(ctx, oldRelayNodeID)
		}
		if prepared.IsActive() {
			s.applyRelayInboundUpsert(ctx, prepared.RelayNodeID, prepared)
		} else {
			s.syncRelayProbesOnly(ctx, prepared.RelayNodeID)
		}
	} else {
		if prepared.IsActive() {
			s.applyRelayInboundUpdate(ctx, prepared.RelayNodeID, existing.InboundTag(), prepared)
		} else if wasActive {
			s.applyRelayInboundDelete(ctx, prepared.RelayNodeID, existing.InboundTag())
		} else {
			s.syncRelayProbesOnly(ctx, prepared.RelayNodeID)
		}
	}

	updated, err := s.GetByID(id)
	if err != nil {
		return nil, err
	}
	s.BroadcastForwardsIfConnected()
	nodeSvc.BroadcastNodesIfConnected()
	return updated, nil
}

func (s *ForwardService) Delete(ctx context.Context, id int) error {
	db := database.GetDB()
	var existing model.Forward
	if err := db.Where("id = ?", id).First(&existing).Error; err != nil {
		return err
	}
	nodeSvc := &NodeService{}
	if err := db.Transaction(func(tx *gorm.DB) error {
		if dErr := tx.Where("id = ?", id).Delete(&model.Forward{}).Error; dErr != nil {
			return dErr
		}
		return nodeSvc.MarkNodeDirtyTx(tx, existing.RelayNodeID)
	}); err != nil {
		return err
	}
	ClearForwardProbeHistory(id)
	if existing.IsActive() {
		s.applyRelayInboundDelete(ctx, existing.RelayNodeID, existing.InboundTag())
	} else {
		s.syncRelayProbesOnly(ctx, existing.RelayNodeID)
	}
	s.BroadcastForwardsIfConnected()
	nodeSvc.BroadcastNodesIfConnected()
	return nil
}

func (s *ForwardService) SetEnable(ctx context.Context, id int, enable bool) (*model.Forward, error) {
	db := database.GetDB()
	var existing model.Forward
	if err := db.Where("id = ?", id).First(&existing).Error; err != nil {
		return nil, err
	}
	if existing.Enable == enable {
		return s.GetByID(id)
	}
	wasActive := existing.IsActive()
	existing.Enable = enable
	if enable {
		existing.AutoDisabled = shouldAutoDisableForward(existing.TotalBytes, existing.Up, existing.Down, existing.ExpiryTime, time.Now().UnixMilli())
	}
	nowActive := existing.IsActive()

	nodeSvc := &NodeService{}
	if err := db.Transaction(func(tx *gorm.DB) error {
		if uErr := tx.Model(&model.Forward{}).Where("id = ?", id).Updates(map[string]any{
			"enable":        existing.Enable,
			"auto_disabled": existing.AutoDisabled,
			"updated_at":    time.Now().UnixMilli(),
		}).Error; uErr != nil {
			return uErr
		}
		return nodeSvc.MarkNodeDirtyTx(tx, existing.RelayNodeID)
	}); err != nil {
		return nil, err
	}

	if nowActive && !wasActive {
		s.applyRelayInboundUpsert(ctx, existing.RelayNodeID, &existing)
	} else if !nowActive && wasActive {
		s.applyRelayInboundDelete(ctx, existing.RelayNodeID, existing.InboundTag())
	}

	updated, err := s.GetByID(id)
	if err != nil {
		return nil, err
	}
	s.BroadcastForwardsIfConnected()
	nodeSvc.BroadcastNodesIfConnected()
	return updated, nil
}

func (s *ForwardService) ResetTraffic(ctx context.Context, id int) (*model.Forward, error) {
	db := database.GetDB()
	var existing model.Forward
	if err := db.Where("id = ?", id).First(&existing).Error; err != nil {
		return nil, err
	}
	wasActive := existing.IsActive()
	existing.Up = 0
	existing.Down = 0
	existing.AutoDisabled = shouldAutoDisableForward(existing.TotalBytes, 0, 0, existing.ExpiryTime, time.Now().UnixMilli())
	nowActive := existing.IsActive()

	nodeSvc := &NodeService{}
	if err := db.Transaction(func(tx *gorm.DB) error {
		if uErr := tx.Model(&model.Forward{}).Where("id = ?", id).Updates(map[string]any{
			"up":            int64(0),
			"down":          int64(0),
			"auto_disabled": existing.AutoDisabled,
			"updated_at":    time.Now().UnixMilli(),
		}).Error; uErr != nil {
			return uErr
		}
		if nowActive != wasActive {
			return nodeSvc.MarkNodeDirtyTx(tx, existing.RelayNodeID)
		}
		return nil
	}); err != nil {
		return nil, err
	}

	if nowActive && !wasActive {
		s.applyRelayInboundUpsert(ctx, existing.RelayNodeID, &existing)
	}

	updated, err := s.GetByID(id)
	if err != nil {
		return nil, err
	}
	s.BroadcastForwardsIfConnected()
	nodeSvc.BroadcastNodesIfConnected()
	return updated, nil
}

func (s *ForwardService) Bulk(ctx context.Context, in ForwardBulkInput) (*ForwardBulkResult, error) {
	res := &ForwardBulkResult{Skipped: []ForwardBulkSkip{}}
	if len(in.Ids) == 0 {
		return res, nil
	}
	action := strings.ToLower(strings.TrimSpace(in.Action))
	switch action {
	case "enable", "disable":
		enable := action == "enable"
		for _, id := range in.Ids {
			if _, err := s.SetEnable(ctx, id, enable); err != nil {
				res.Skipped = append(res.Skipped, ForwardBulkSkip{Id: id, Reason: err.Error()})
				continue
			}
			res.Updated++
		}
		return res, nil

	case "resettraffic", "reset_traffic":
		for _, id := range in.Ids {
			if _, err := s.ResetTraffic(ctx, id); err != nil {
				res.Skipped = append(res.Skipped, ForwardBulkSkip{Id: id, Reason: err.Error()})
				continue
			}
			res.Updated++
		}
		return res, nil

	case "delete":
		for _, id := range in.Ids {
			if err := s.Delete(ctx, id); err != nil {
				res.Skipped = append(res.Skipped, ForwardBulkSkip{Id: id, Reason: err.Error()})
				continue
			}
			res.Updated++
		}
		return res, nil

	case "renew":
		if in.AddDays <= 0 && in.AddBytes <= 0 {
			return nil, common.NewError("续期天数或追加流量至少需要大于 0")
		}
		db := database.GetDB()
		nowMs := time.Now().UnixMilli()
		for _, id := range in.Ids {
			var f model.Forward
			if err := db.Where("id = ?", id).First(&f).Error; err != nil {
				res.Skipped = append(res.Skipped, ForwardBulkSkip{Id: id, Reason: err.Error()})
				continue
			}
			nextTotal := f.TotalBytes
			if in.AddBytes > 0 {
				if nextTotal > 0 {
					nextTotal += in.AddBytes
				} else {
					nextTotal = in.AddBytes
				}
			}
			nextExpiry := f.ExpiryTime
			if in.AddDays > 0 {
				base := max(nowMs, f.ExpiryTime)
				nextExpiry = base + int64(in.AddDays)*86400000
			}
			en := f.Enable
			if _, err := s.Update(ctx, id, ForwardFormInput{
				RelayNodeID:     f.RelayNodeID,
				ListenPort:      f.ListenPort,
				Network:         f.Network,
				TargetInboundID: f.TargetInboundID,
				TargetHost:      f.TargetHost,
				TargetPort:      f.TargetPort,
				Remark:          f.Remark,
				ClientID:        f.ClientID,
				TotalBytes:      nextTotal,
				ExpiryTime:      nextExpiry,
				Enable:          &en,
			}); err != nil {
				res.Skipped = append(res.Skipped, ForwardBulkSkip{Id: id, Reason: err.Error()})
				continue
			}
			res.Updated++
		}
		return res, nil

	case "migrate":
		if in.TargetRelayNodeID <= 0 {
			return nil, common.NewError("请选择迁移目标中转节点")
		}
		db := database.GetDB()
		var targetNode model.Node
		if err := db.Where("id = ?", in.TargetRelayNodeID).First(&targetNode).Error; err != nil {
			return nil, common.NewError("目标中转节点不存在")
		}
		for _, id := range in.Ids {
			var f model.Forward
			if err := db.Where("id = ?", id).First(&f).Error; err != nil {
				res.Skipped = append(res.Skipped, ForwardBulkSkip{Id: id, Reason: err.Error()})
				continue
			}
			if f.RelayNodeID == in.TargetRelayNodeID {
				res.Updated++
				continue
			}
			nextPort := f.ListenPort
			if conflict, cErr := checkForwardPortConflict(in.TargetRelayNodeID, nextPort, f.Network, 0); cErr != nil {
				res.Skipped = append(res.Skipped, ForwardBulkSkip{Id: id, Reason: cErr.Error()})
				continue
			} else if conflict != nil {
				if !in.AutoReassignPort {
					res.Skipped = append(res.Skipped, ForwardBulkSkip{Id: id, Reason: conflict.String()})
					continue
				}
				nextPort = 0
			}
			en := f.Enable
			if _, err := s.Update(ctx, id, ForwardFormInput{
				RelayNodeID:     in.TargetRelayNodeID,
				ListenPort:      nextPort,
				Network:         f.Network,
				TargetInboundID: f.TargetInboundID,
				TargetHost:      f.TargetHost,
				TargetPort:      f.TargetPort,
				Remark:          f.Remark,
				ClientID:        f.ClientID,
				TotalBytes:      f.TotalBytes,
				ExpiryTime:      f.ExpiryTime,
				Enable:          &en,
			}); err != nil {
				res.Skipped = append(res.Skipped, ForwardBulkSkip{Id: id, Reason: err.Error()})
				continue
			}
			res.Updated++
		}
		return res, nil

	default:
		return nil, common.NewError("不支持的批量操作: ", in.Action)
	}
}

func (s *ForwardService) ReconcileQuotas(ctx context.Context) (int, int, error) {
	db := database.GetDB()
	if db == nil {
		return 0, 0, nil
	}
	nowMs := time.Now().UnixMilli()

	var toDisable []model.Forward
	if err := db.Where("auto_disabled = ? AND ((total_bytes > 0 AND up + down >= total_bytes) OR (expiry_time > 0 AND expiry_time <= ?))", false, nowMs).
		Find(&toDisable).Error; err != nil {
		return 0, 0, err
	}

	var toRestore []model.Forward
	if err := db.Where("auto_disabled = ? AND (total_bytes <= 0 OR up + down < total_bytes) AND (expiry_time <= 0 OR expiry_time > ?)", true, nowMs).
		Find(&toRestore).Error; err != nil {
		return 0, 0, err
	}

	if len(toDisable) == 0 && len(toRestore) == 0 {
		return 0, 0, nil
	}

	nodeSvc := &NodeService{}
	dirtyNodes := make(map[int]struct{})

	if err := db.Transaction(func(tx *gorm.DB) error {
		if len(toDisable) > 0 {
			ids := make([]int, 0, len(toDisable))
			for _, f := range toDisable {
				ids = append(ids, f.Id)
				if f.Enable {
					dirtyNodes[f.RelayNodeID] = struct{}{}
				}
			}
			if uErr := tx.Model(&model.Forward{}).Where("id IN ?", ids).Updates(map[string]any{
				"auto_disabled": true,
				"updated_at":    nowMs,
			}).Error; uErr != nil {
				return uErr
			}
		}
		if len(toRestore) > 0 {
			ids := make([]int, 0, len(toRestore))
			for _, f := range toRestore {
				ids = append(ids, f.Id)
				if f.Enable {
					dirtyNodes[f.RelayNodeID] = struct{}{}
				}
			}
			if uErr := tx.Model(&model.Forward{}).Where("id IN ?", ids).Updates(map[string]any{
				"auto_disabled": false,
				"updated_at":    nowMs,
			}).Error; uErr != nil {
				return uErr
			}
		}
		for nid := range dirtyNodes {
			if mErr := nodeSvc.MarkNodeDirtyTx(tx, nid); mErr != nil {
				return mErr
			}
		}
		return nil
	}); err != nil {
		return 0, 0, err
	}

	for i := range toDisable {
		if toDisable[i].Enable {
			s.applyRelayInboundDelete(ctx, toDisable[i].RelayNodeID, toDisable[i].InboundTag())
		}
	}
	for i := range toRestore {
		toRestore[i].AutoDisabled = false
		if toRestore[i].Enable {
			s.applyRelayInboundUpsert(ctx, toRestore[i].RelayNodeID, &toRestore[i])
		}
	}

	s.BroadcastForwardsIfConnected()
	nodeSvc.BroadcastNodesIfConnected()
	return len(toDisable), len(toRestore), nil
}

func (s *ForwardService) GetShareLinks(id int, reqHost string) ([]ForwardShareLink, error) {
	db := database.GetDB()
	var fwd model.Forward
	if err := db.Where("id = ?", id).First(&fwd).Error; err != nil {
		return nil, err
	}
	if fwd.TargetInboundID == nil || *fwd.TargetInboundID <= 0 {
		return []ForwardShareLink{}, nil
	}
	var ib model.Inbound
	if err := db.Where("id = ?", *fwd.TargetInboundID).First(&ib).Error; err != nil {
		return []ForwardShareLink{}, nil
	}
	var relayNode model.Node
	if err := db.Where("id = ?", fwd.RelayNodeID).First(&relayNode).Error; err != nil {
		return nil, err
	}

	var landingNode *model.Node
	landingID := database.LocalNodeID()
	if ib.NodeID != nil && *ib.NodeID > 0 {
		landingID = *ib.NodeID
	}
	if landingID > 0 {
		var ln model.Node
		if db.Where("id = ?", landingID).First(&ln).Error == nil {
			landingNode = &ln
		}
	}

	webDomain, _ := (&SettingService{}).GetWebDomain()
	fallbackHost := preferPublicSubHost(extractBareSubHost(reqHost), webDomain)
	relayHost := relayNode.EffectivePublicHost()
	if relayHost == "" {
		relayHost = fallbackHost
	}
	if relayHost == "" {
		return []ForwardShareLink{}, nil
	}

	remark := composeRelaySubRemark(relayNode.Name, landingNode, &ib)

	var links []model.ClientInbound
	q := db.Where("inbound_id = ?", ib.Id)
	if fwd.ClientID != nil && *fwd.ClientID > 0 {
		q = q.Where("client_id = ?", *fwd.ClientID)
	}
	if err := q.Order("client_id ASC").Find(&links).Error; err != nil || len(links) == 0 {
		return []ForwardShareLink{}, nil
	}

	clientIDs := make([]int, 0, len(links))
	flowByClient := make(map[int]string, len(links))
	for _, ci := range links {
		clientIDs = append(clientIDs, ci.ClientId)
		flowByClient[ci.ClientId] = ci.FlowOverride
	}

	var records []model.ClientRecord
	if err := db.Where("id IN ? AND enable = ?", clientIDs, true).Order("id ASC").Find(&records).Error; err != nil {
		return nil, err
	}

	var settings map[string]any
	_ = json.Unmarshal([]byte(ib.Settings), &settings)
	if settings == nil {
		settings = map[string]any{}
	}
	var stream map[string]any
	_ = json.Unmarshal([]byte(ib.StreamSettings), &stream)
	if stream == nil {
		stream = map[string]any{}
	}
	inboundSvc := InboundService{}
	storedClients, _ := inboundSvc.GetClients(&ib)

	out := make([]ForwardShareLink, 0, len(records))
	for _, rec := range records {
		client := *rec.ToClient()
		for _, sc := range storedClients {
			if strings.EqualFold(sc.Email, rec.Email) {
				if !sc.Enable {
					client.Enable = false
				}
				if sc.ID != "" {
					client.ID = sc.ID
				}
				if sc.Password != "" {
					client.Password = sc.Password
				}
				if sc.Auth != "" {
					client.Auth = sc.Auth
				}
				if sc.Flow != "" {
					client.Flow = sc.Flow
				}
				if sc.Security != "" {
					client.Security = sc.Security
				}
				break
			}
		}
		if !client.Enable {
			continue
		}
		if override := flowByClient[rec.Id]; override != "" {
			client.Flow = override
		}
		uri := buildSingleProtocolSubLink(&ib, settings, stream, client, relayHost, fwd.ListenPort, "same", remark, nil)
		if uri == "" {
			continue
		}
		out = append(out, ForwardShareLink{
			ClientID:    rec.Id,
			ClientEmail: rec.Email,
			Remark:      remark,
			Link:        uri,
		})
	}
	return out, nil
}

func (s *ForwardService) BroadcastForwardsIfConnected() {
	if !websocket.HasClients() {
		return
	}
	list, err := s.List(ForwardListFilter{})
	if err != nil {
		return
	}
	websocket.BroadcastForwards(list)
	BroadcastAlertsIfConnected()
}

func (s *ForwardService) applyRelayInboundUpsert(ctx context.Context, relayNodeID int, fwd *model.Forward) {
	node, err := (&NodeService{}).GetById(relayNodeID)
	if err != nil || node == nil || node.QuotaExceeded {
		return
	}
	if node.IsLocal() {
		s.applyLocalMasterForwardUpsert(node.Id, fwd)
		return
	}
	hub := agenthub.GetGlobal()
	if hub == nil || !hub.IsOnline(relayNodeID) {
		return
	}
	probes := s.BuildNodeProbeTargets(relayNodeID)
	var mutRes agentproto.MutationResult
	callErr := hub.Call(ctx, relayNodeID, agentproto.MethodAddInbound, agentproto.InboundMutationRequest{
		ConfigRev: node.ConfigRev,
		Inbound:   fwd.GenXrayInboundConfig(),
		Probes:    &probes,
	}, &mutRes)
	if callErr == nil {
		s.markRelayNodeHotSynced(relayNodeID, node.ConfigRev, node.ConfigDirtyAt, mutRes.AppliedRev)
		return
	}
	logger.Warningf("forward: hot add_inbound %s on node %d failed, falling back to sync_config: %v", fwd.InboundTag(), relayNodeID, callErr)
	_ = (&NodeService{}).SyncAgentNode(ctx, relayNodeID)
}

func (s *ForwardService) applyRelayInboundUpdate(ctx context.Context, relayNodeID int, oldTag string, fwd *model.Forward) {
	node, err := (&NodeService{}).GetById(relayNodeID)
	if err != nil || node == nil || node.QuotaExceeded {
		return
	}
	if node.IsLocal() {
		s.applyLocalMasterForwardUpsert(node.Id, fwd)
		return
	}
	hub := agenthub.GetGlobal()
	if hub == nil || !hub.IsOnline(relayNodeID) {
		return
	}
	probes := s.BuildNodeProbeTargets(relayNodeID)
	var mutRes agentproto.MutationResult
	callErr := hub.Call(ctx, relayNodeID, agentproto.MethodUpdateInbound, agentproto.UpdateInboundRequest{
		ConfigRev: node.ConfigRev,
		OldTag:    oldTag,
		Enable:    fwd.IsActive(),
		Inbound:   fwd.GenXrayInboundConfig(),
		Probes:    &probes,
	}, &mutRes)
	if callErr == nil {
		s.markRelayNodeHotSynced(relayNodeID, node.ConfigRev, node.ConfigDirtyAt, mutRes.AppliedRev)
		return
	}
	logger.Warningf("forward: hot update_inbound %s on node %d failed, falling back to sync_config: %v", fwd.InboundTag(), relayNodeID, callErr)
	_ = (&NodeService{}).SyncAgentNode(ctx, relayNodeID)
}

func (s *ForwardService) applyRelayInboundDelete(ctx context.Context, relayNodeID int, tag string) {
	node, err := (&NodeService{}).GetById(relayNodeID)
	if err != nil || node == nil {
		return
	}
	if node.IsLocal() {
		s.applyLocalMasterForwardDelete(node.Id, tag)
		return
	}
	hub := agenthub.GetGlobal()
	if hub == nil || !hub.IsOnline(relayNodeID) {
		return
	}
	probes := s.BuildNodeProbeTargets(relayNodeID)
	var mutRes agentproto.MutationResult
	callErr := hub.Call(ctx, relayNodeID, agentproto.MethodDelInbound, agentproto.DelInboundRequest{
		ConfigRev: node.ConfigRev,
		Tag:       tag,
		Probes:    &probes,
	}, &mutRes)
	if callErr == nil {
		s.markRelayNodeHotSynced(relayNodeID, node.ConfigRev, node.ConfigDirtyAt, mutRes.AppliedRev)
		return
	}
	logger.Warningf("forward: hot del_inbound %s on node %d failed, falling back to sync_config: %v", tag, relayNodeID, callErr)
	_ = (&NodeService{}).SyncAgentNode(ctx, relayNodeID)
}

func (s *ForwardService) syncRelayProbesOnly(ctx context.Context, relayNodeID int) {
	node, err := (&NodeService{}).GetById(relayNodeID)
	if err != nil || node == nil || node.IsLocal() {
		return
	}
	hub := agenthub.GetGlobal()
	if hub != nil && hub.IsOnline(relayNodeID) {
		_ = (&NodeService{}).SyncAgentNode(ctx, relayNodeID)
	}
}

func (s *ForwardService) markRelayNodeHotSynced(nodeID int, rev int64, dirtyAt int64, appliedRev int64) {
	if appliedRev <= 0 {
		appliedRev = rev
	}
	db := database.GetDB()
	_ = db.Model(&model.Node{}).Where("id = ?", nodeID).Updates(map[string]any{
		"applied_rev": appliedRev,
		"last_error":  "",
	}).Error
	_ = db.Model(&model.Node{}).
		Where("id = ? AND config_dirty_at = ? AND config_rev = ?", nodeID, dirtyAt, rev).
		Update("config_dirty", false).Error
}

func (s *ForwardService) applyLocalMasterForwardUpsert(localNodeID int, fwd *model.Forward) {
	db := database.GetDB()
	_ = db.Model(&model.Node{}).Where("id = ?", localNodeID).Updates(map[string]any{
		"applied_rev":  gorm.Expr("config_rev"),
		"config_dirty": false,
	}).Error

	proc := currentXrayProcess()
	if proc == nil || !proc.IsRunning() {
		(&XrayService{}).SetToNeedRestart()
		go s.ProbeLocalRelayForwards(context.Background())
		return
	}

	rawIb, err := json.Marshal(fwd.GenXrayInboundConfig())
	if err != nil {
		(&XrayService{}).SetToNeedRestart()
		return
	}
	fullCfg, cfgErr := (&XrayService{}).GetXrayConfig()
	var api xray.XrayAPI
	if initErr := api.Init(proc.GetAPIPort()); initErr != nil {
		(&XrayService{}).SetToNeedRestart()
		return
	}
	defer api.Close()

	if cfgErr == nil && fullCfg != nil && len(fullCfg.RouterConfig) > 0 {
		_ = api.ApplyRoutingConfig(fullCfg.RouterConfig)
	}
	_ = api.DelInbound(fwd.InboundTag())
	if addErr := api.AddInbound(rawIb); addErr != nil {
		logger.Warning("local forward hot AddInbound failed, scheduling xray restart:", addErr)
		(&XrayService{}).SetToNeedRestart()
	}
	go s.ProbeLocalRelayForwards(context.Background())
}

func (s *ForwardService) applyLocalMasterForwardDelete(localNodeID int, tag string) {
	db := database.GetDB()
	_ = db.Model(&model.Node{}).Where("id = ?", localNodeID).Updates(map[string]any{
		"applied_rev":  gorm.Expr("config_rev"),
		"config_dirty": false,
	}).Error

	proc := currentXrayProcess()
	if proc == nil || !proc.IsRunning() {
		return
	}
	var api xray.XrayAPI
	if initErr := api.Init(proc.GetAPIPort()); initErr != nil {
		(&XrayService{}).SetToNeedRestart()
		return
	}
	defer api.Close()

	if delErr := api.DelInbound(tag); delErr != nil && !xray.IsMissingHandlerErr(delErr) {
		(&XrayService{}).SetToNeedRestart()
		return
	}
	if fullCfg, cfgErr := (&XrayService{}).GetXrayConfig(); cfgErr == nil && fullCfg != nil && len(fullCfg.RouterConfig) > 0 {
		_ = api.ApplyRoutingConfig(fullCfg.RouterConfig)
	}
}

func SyncLandingNodeForwardsTargetHost(ctx context.Context, landingNodeID int, newPublicHost string) {
	if landingNodeID <= 0 || strings.TrimSpace(newPublicHost) == "" {
		return
	}
	db := database.GetDB()
	var inboundIDs []int
	q := db.Model(&model.Inbound{}).Select("id")
	if landingNodeID == database.LocalNodeID() {
		q = q.Where("node_id = ? OR node_id IS NULL OR node_id <= 0", landingNodeID)
	} else {
		q = q.Where("node_id = ?", landingNodeID)
	}
	if err := q.Where("share_addr_strategy <> 'custom' OR share_addr = ''").Pluck("id", &inboundIDs).Error; err != nil || len(inboundIDs) == 0 {
		return
	}
	var forwards []model.Forward
	if err := db.Where("target_inbound_id IN ? AND target_host <> ?", inboundIDs, newPublicHost).Find(&forwards).Error; err != nil || len(forwards) == 0 {
		return
	}
	nodeSvc := &NodeService{}
	fwdSvc := &ForwardService{}
	dirtyRelays := make(map[int]struct{})
	_ = db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&model.Forward{}).Where("target_inbound_id IN ?", inboundIDs).Updates(map[string]any{
			"target_host": newPublicHost,
			"updated_at":  time.Now().UnixMilli(),
		}).Error; err != nil {
			return err
		}
		for _, f := range forwards {
			dirtyRelays[f.RelayNodeID] = struct{}{}
		}
		for rid := range dirtyRelays {
			if err := nodeSvc.MarkNodeDirtyTx(tx, rid); err != nil {
				return err
			}
		}
		return nil
	})
	for i := range forwards {
		forwards[i].TargetHost = newPublicHost
		if forwards[i].IsActive() {
			fwdSvc.applyRelayInboundUpdate(ctx, forwards[i].RelayNodeID, forwards[i].InboundTag(), &forwards[i])
		}
	}
	fwdSvc.BroadcastForwardsIfConnected()
}

func SyncInboundForwardsTargetPort(ctx context.Context, inboundID int, newPort int) {
	if inboundID <= 0 || newPort < 1 || newPort > 65535 {
		return
	}
	db := database.GetDB()
	var forwards []model.Forward
	if err := db.Where("target_inbound_id = ? AND target_port <> ?", inboundID, newPort).Find(&forwards).Error; err != nil || len(forwards) == 0 {
		return
	}
	nodeSvc := &NodeService{}
	fwdSvc := &ForwardService{}
	dirtyRelays := make(map[int]struct{})
	_ = db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&model.Forward{}).Where("target_inbound_id = ?", inboundID).Updates(map[string]any{
			"target_port": newPort,
			"updated_at":  time.Now().UnixMilli(),
		}).Error; err != nil {
			return err
		}
		for _, f := range forwards {
			dirtyRelays[f.RelayNodeID] = struct{}{}
		}
		for rid := range dirtyRelays {
			if err := nodeSvc.MarkNodeDirtyTx(tx, rid); err != nil {
				return err
			}
		}
		return nil
	})
	for i := range forwards {
		forwards[i].TargetPort = newPort
		if forwards[i].IsActive() {
			fwdSvc.applyRelayInboundUpdate(ctx, forwards[i].RelayNodeID, forwards[i].InboundTag(), &forwards[i])
		}
	}
	fwdSvc.BroadcastForwardsIfConnected()
}
