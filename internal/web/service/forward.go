package service

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"slices"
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
	RelayNodeID      int    `json:"relayNodeId" form:"relayNodeId" example:"2"`
	ListenPort       int    `json:"listenPort" form:"listenPort" example:"30012"`
	Network          string `json:"network" form:"network" example:"tcp,udp"`
	TargetInboundID  *int   `json:"targetInboundId,omitempty" form:"targetInboundId"`
	TargetForwardID  *int   `json:"targetForwardId,omitempty" form:"targetForwardId"`
	TargetHost       string `json:"targetHost" form:"targetHost" example:"jp1.example.com"`
	TargetPort       int    `json:"targetPort" form:"targetPort" example:"443"`
	TargetHostCustom *bool  `json:"targetHostCustom,omitempty" form:"targetHostCustom"`
	ExternalLink     string `json:"externalLink,omitempty" form:"externalLink"`
	SubRemark        string `json:"subRemark,omitempty" form:"subRemark"`
	SubSortIndex     *int   `json:"subSortIndex,omitempty" form:"subSortIndex"`
	Remark           string `json:"remark" form:"remark" example:"专线转发"`
	ClientID         *int   `json:"clientId,omitempty" form:"clientId"`
	TotalBytes       int64  `json:"totalBytes" form:"totalBytes"`
	ExpiryTime       int64  `json:"expiryTime" form:"expiryTime"`
	Enable           *bool  `json:"enable,omitempty" form:"enable"`
	ForceDirectSub   *bool  `json:"forceDirectSub,omitempty" form:"forceDirectSub"`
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
			if f.LandingNodeID == filter.LandingNodeID || f.TerminalNodeID == filter.LandingNodeID {
				filtered = append(filtered, f)
			}
		}
		rows = filtered
	}
	if filter.NodeID > 0 {
		filtered := make([]*model.Forward, 0, len(rows))
		for _, f := range rows {
			if f.RelayNodeID == filter.NodeID || f.LandingNodeID == filter.NodeID || f.TerminalNodeID == filter.NodeID {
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

	const maxForwardChainHops = 16
	allFwdsByID := make(map[int]*model.Forward, len(rows))
	hasChained := false
	for _, r := range rows {
		allFwdsByID[r.Id] = r
		if r.TargetForwardID != nil && *r.TargetForwardID > 0 {
			hasChained = true
		}
	}
	if hasChained {
		var allRows []model.Forward
		if err := db.Find(&allRows).Error; err == nil {
			for i := range allRows {
				item := &allRows[i]
				if _, exists := allFwdsByID[item.Id]; !exists {
					allFwdsByID[item.Id] = item
				}
			}
		}
	}

	nodeIDSet := make(map[int]struct{})
	inboundIDSet := make(map[int]struct{})
	clientIDSet := make(map[int]struct{})
	for _, r := range allFwdsByID {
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

	localID := database.LocalNodeID()
	inboundsByID := make(map[int]*model.Inbound, len(inboundIDSet))
	if len(inboundIDSet) > 0 {
		ids := make([]int, 0, len(inboundIDSet))
		for id := range inboundIDSet {
			ids = append(ids, id)
		}
		var inbounds []model.Inbound
		if err := db.Select("id", "remark", "tag", "protocol", "port", "enable", "node_id", "up", "down").Where("id IN ?", ids).Find(&inbounds).Error; err == nil {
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

	nodeDisplay := func(nodeID int) string {
		if n := nodesByID[nodeID]; n != nil && strings.TrimSpace(n.Name) != "" {
			return strings.TrimSpace(n.Name)
		}
		return fmt.Sprintf("#%d", nodeID)
	}
	landingDisplay := func(n *model.Node, ib *model.Inbound) string {
		if n != nil && strings.TrimSpace(n.Name) != "" {
			return strings.TrimSpace(n.Name)
		}
		if ib != nil && strings.TrimSpace(ib.Remark) != "" {
			return strings.TrimSpace(ib.Remark)
		}
		if ib != nil {
			return ib.Tag
		}
		return ""
	}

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

		relay := nodesByID[r.RelayNodeID]
		if relay != nil {
			r.RelayNodeName = relay.Name
			r.RelayNodeMode = relay.Mode
			r.RelayCountryCode = relay.CountryCode
			r.RelayPublicHost = relay.EffectivePublicHost()
		}
		isExternalRelay := relay != nil && relay.IsExternal()
		hasDownstreamSample := false
		if r.ClientID != nil && *r.ClientID > 0 {
			r.ClientEmail = clientsByID[*r.ClientID]
		}

		hopNames := []string{nodeDisplay(r.RelayNodeID)}

		if r.TargetInboundID != nil && *r.TargetInboundID > 0 {
			ib := inboundsByID[*r.TargetInboundID]
			if ib == nil {
				r.UpstreamBrokenReason = "关联的目标入站已被删除"
			} else {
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
				r.TerminalInboundID = ib.Id
				r.TerminalNodeID = nid
				landing := nodesByID[nid]
				if landing != nil {
					r.LandingNodeName = landing.Name
					r.LandingCountryCode = landing.CountryCode
					r.TerminalNodeName = landing.Name
					if !landing.Enable {
						r.UpstreamBrokenReason = fmt.Sprintf("目标节点 %s 已停用", landing.Name)
					} else if landing.QuotaExceeded {
						r.UpstreamBrokenReason = fmt.Sprintf("目标节点 %s 月流量超额已暂停", landing.Name)
					}
				}
				if !ib.Enable && r.UpstreamBrokenReason == "" {
					r.UpstreamBrokenReason = fmt.Sprintf("目标入站 %s 已停用", r.TargetInboundRemark)
				}
				disp := landingDisplay(landing, ib)
				if disp != "" {
					hopNames = append(hopNames, disp)
				}
				if isExternalRelay {
					r.DownstreamUp = ib.Up
					r.DownstreamDown = ib.Down
					r.DownstreamSource = disp
				}
			}
		} else if r.TargetForwardID != nil && *r.TargetForwardID > 0 {
			next := allFwdsByID[*r.TargetForwardID]
			if next == nil {
				r.UpstreamBrokenReason = "关联的下一跳转发规则已被删除"
			} else {
				r.TargetForwardListenPort = next.ListenPort
				r.TargetForwardRemark = strings.TrimSpace(next.Remark)
				if r.TargetForwardRemark == "" {
					r.TargetForwardRemark = next.InboundTag()
				}
				r.LandingNodeID = next.RelayNodeID
				if nextNode := nodesByID[next.RelayNodeID]; nextNode != nil {
					r.LandingNodeName = nextNode.Name
					r.LandingCountryCode = nextNode.CountryCode
				}

				visited := map[int]bool{r.Id: true}
				step := next
				for depth := 0; depth < maxForwardChainHops && step != nil; depth++ {
					if visited[step.Id] {
						r.UpstreamBrokenReason = "转发链路存在环路"
						break
					}
					visited[step.Id] = true
					stepNode := nodesByID[step.RelayNodeID]
					stepNodeName := nodeDisplay(step.RelayNodeID)
					hopNames = append(hopNames, stepNodeName)

					if isExternalRelay && !hasDownstreamSample && stepNode != nil && !stepNode.IsExternal() {
						r.DownstreamUp = step.Up
						r.DownstreamDown = step.Down
						r.DownstreamSource = fmt.Sprintf("%s:%d", stepNodeName, step.ListenPort)
						hasDownstreamSample = true
					}

					if r.UpstreamBrokenReason == "" {
						if stepNode != nil && !stepNode.Enable {
							r.UpstreamBrokenReason = fmt.Sprintf("下游节点 %s 已停用", stepNodeName)
						} else if stepNode != nil && stepNode.QuotaExceeded {
							r.UpstreamBrokenReason = fmt.Sprintf("下游节点 %s 月流量超额已暂停", stepNodeName)
						} else if !step.Enable {
							r.UpstreamBrokenReason = fmt.Sprintf("下游转发 %s:%d 已停用", stepNodeName, step.ListenPort)
						} else if step.AutoDisabled {
							r.UpstreamBrokenReason = fmt.Sprintf("下游转发 %s:%d 因超额或到期已自动停用", stepNodeName, step.ListenPort)
						}
					}

					if step.TargetForwardID != nil && *step.TargetForwardID > 0 {
						nextStep := allFwdsByID[*step.TargetForwardID]
						if nextStep == nil {
							if r.UpstreamBrokenReason == "" {
								r.UpstreamBrokenReason = "下游关联的转发规则已被删除"
							}
							break
						}
						step = nextStep
						continue
					}
					if step.TargetInboundID != nil && *step.TargetInboundID > 0 {
						ib := inboundsByID[*step.TargetInboundID]
						if ib == nil {
							if r.UpstreamBrokenReason == "" {
								r.UpstreamBrokenReason = "末端落地入站已被删除"
							}
						} else {
							r.TerminalInboundID = ib.Id
							r.TargetInboundRemark = ib.Remark
							if r.TargetInboundRemark == "" {
								r.TargetInboundRemark = ib.Tag
							}
							r.TargetInboundProtocol = string(ib.Protocol)
							termNID := localID
							if ib.NodeID != nil && *ib.NodeID > 0 {
								termNID = *ib.NodeID
							}
							r.TerminalNodeID = termNID
							termNode := nodesByID[termNID]
							if termNode != nil {
								r.TerminalNodeName = termNode.Name
								if r.UpstreamBrokenReason == "" {
									if !termNode.Enable {
										r.UpstreamBrokenReason = fmt.Sprintf("末端节点 %s 已停用", termNode.Name)
									} else if termNode.QuotaExceeded {
										r.UpstreamBrokenReason = fmt.Sprintf("末端节点 %s 月流量超额已暂停", termNode.Name)
									}
								}
							}
							if !ib.Enable && r.UpstreamBrokenReason == "" {
								r.UpstreamBrokenReason = fmt.Sprintf("末端落地入站 %s 已停用", r.TargetInboundRemark)
							}
							disp := landingDisplay(termNode, ib)
							if disp != "" {
								hopNames = append(hopNames, disp)
							}
							if isExternalRelay && !hasDownstreamSample {
								r.DownstreamUp = ib.Up
								r.DownstreamDown = ib.Down
								r.DownstreamSource = disp
								hasDownstreamSample = true
							}
						}
						break
					}
					if strings.TrimSpace(step.ExternalLink) != "" {
						if parsed, pErr := ParseExternalProxyURI(step.ExternalLink); pErr == nil {
							r.TerminalExternalProtocol = parsed.Protocol
						}
					}
					if strings.TrimSpace(step.Remark) != "" {
						hopNames = append(hopNames, strings.TrimSpace(step.Remark))
					} else if strings.TrimSpace(step.TargetHost) != "" && step.TargetPort > 0 {
						hopNames = append(hopNames, fmt.Sprintf("%s:%d", step.TargetHost, step.TargetPort))
					}
					break
				}
			}
		} else {
			if strings.TrimSpace(r.ExternalLink) != "" {
				if parsed, pErr := ParseExternalProxyURI(r.ExternalLink); pErr == nil {
					r.TerminalExternalProtocol = parsed.Protocol
				}
			}
			if strings.TrimSpace(r.TargetHost) != "" && r.TargetPort > 0 {
				hopNames = append(hopNames, fmt.Sprintf("%s:%d", r.TargetHost, r.TargetPort))
			}
		}

		if len(hopNames) >= 2 {
			r.ChainDisplay = strings.Join(hopNames, " → ")
		}
	}
	return nil
}

func resolveForwardTargetEndpoint(tf *model.Forward, tfRelayNode *model.Node) (string, int, error) {
	if tf == nil {
		return "", 0, common.NewError("目标转发规则不存在")
	}
	if tf.ListenPort < 1 || tf.ListenPort > 65535 {
		return "", 0, common.NewError("目标转发监听端口无效")
	}
	host := ""
	if tfRelayNode != nil {
		host = tfRelayNode.EffectivePublicHost()
	}
	if host == "" {
		return "", 0, common.NewError("目标转发所在节点尚未配置对外连接地址（PublicHost / Address），请先完善该节点信息")
	}
	normHost, err := normalizeForwardTargetHost(host)
	if err != nil {
		return "", 0, err
	}
	return normHost, tf.ListenPort, nil
}

func validateForwardNoCycle(
	db *gorm.DB,
	candidateID int,
	candidateRelayNodeID int,
	targetInboundID *int,
	targetForwardID *int,
) error {
	const maxChainDepth = 16
	if candidateID > 0 && targetForwardID != nil && *targetForwardID == candidateID {
		return common.NewError("转发规则不能指向自身（检测到环形转发）")
	}

	var allFwds []model.Forward
	if err := db.Find(&allFwds).Error; err != nil {
		return err
	}
	fwdsByID := make(map[int]model.Forward, len(allFwds)+1)
	upstreamByTargetFwd := make(map[int][]int)
	for _, f := range allFwds {
		if candidateID > 0 && f.Id == candidateID {
			continue
		}
		fwdsByID[f.Id] = f
		if f.TargetForwardID != nil && *f.TargetForwardID > 0 {
			upstreamByTargetFwd[*f.TargetForwardID] = append(upstreamByTargetFwd[*f.TargetForwardID], f.Id)
		}
	}
	synID := candidateID
	if synID <= 0 {
		synID = -1
	}
	cand := model.Forward{
		Id:              synID,
		RelayNodeID:     candidateRelayNodeID,
		TargetInboundID: targetInboundID,
		TargetForwardID: targetForwardID,
	}
	fwdsByID[synID] = cand

	localID := database.LocalNodeID()
	resolveInboundNodeID := func(ibID int) int {
		if ibID <= 0 {
			return 0
		}
		var ib model.Inbound
		if err := db.Select("id", "node_id").Where("id = ?", ibID).First(&ib).Error; err != nil {
			return 0
		}
		if ib.NodeID != nil && *ib.NodeID > 0 {
			return *ib.NodeID
		}
		return localID
	}
	formatNodeChain := func(nodeIDs []int) string {
		if len(nodeIDs) == 0 {
			return ""
		}
		var nodes []model.Node
		nameByID := make(map[int]string, len(nodeIDs))
		if db.Select("id", "name").Where("id IN ?", nodeIDs).Find(&nodes).Error == nil {
			for _, n := range nodes {
				nameByID[n.Id] = strings.TrimSpace(n.Name)
			}
		}
		parts := make([]string, 0, len(nodeIDs))
		for _, nid := range nodeIDs {
			name := nameByID[nid]
			if name == "" {
				name = fmt.Sprintf("#%d", nid)
			}
			parts = append(parts, name)
		}
		return strings.Join(parts, " → ")
	}

	downstreamFwds := []int{synID}
	downstreamNodes := []int{candidateRelayNodeID}
	seenDownFwds := map[int]bool{synID: true}
	var terminalNodeID int

	curr := cand
	for depth := 0; ; depth++ {
		if depth >= maxChainDepth {
			return common.NewError("转发链路跳数超过上限（最多 16 跳），请检查是否存在环路")
		}
		if curr.TargetForwardID != nil && *curr.TargetForwardID > 0 {
			nextID := *curr.TargetForwardID
			if seenDownFwds[nextID] {
				nextFwd, ok := fwdsByID[nextID]
				if ok {
					downstreamNodes = append(downstreamNodes, nextFwd.RelayNodeID)
				}
				return common.NewError("检测到环形转发链路（", formatNodeChain(downstreamNodes), "），禁止创建循环转发")
			}
			nextFwd, ok := fwdsByID[nextID]
			if !ok {
				return common.NewError("目标转发规则不存在")
			}
			seenDownFwds[nextID] = true
			downstreamFwds = append(downstreamFwds, nextID)
			downstreamNodes = append(downstreamNodes, nextFwd.RelayNodeID)
			curr = nextFwd
			continue
		}
		if curr.TargetInboundID != nil && *curr.TargetInboundID > 0 {
			terminalNodeID = resolveInboundNodeID(*curr.TargetInboundID)
		}
		break
	}

	checkFullPathNodes := func(hopNodeIDs []int, termNID int) error {
		if len(hopNodeIDs) < 2 {
			return nil
		}
		fullNodes := make([]int, 0, len(hopNodeIDs)+1)
		fullNodes = append(fullNodes, hopNodeIDs...)
		if termNID > 0 {
			fullNodes = append(fullNodes, termNID)
		}
		seenNode := make(map[int]bool, len(fullNodes))
		for _, nid := range fullNodes {
			if nid <= 0 {
				continue
			}
			if seenNode[nid] {
				return common.NewError("检测到环形转发链路（", formatNodeChain(fullNodes), "），同一条多跳链路中不能重复经过同一节点")
			}
			seenNode[nid] = true
		}
		return nil
	}

	if err := checkFullPathNodes(downstreamNodes, terminalNodeID); err != nil {
		return err
	}

	if candidateID > 0 && len(upstreamByTargetFwd[candidateID]) > 0 {
		var walkUpstream func(currFwdID int, prefixFwds []int, prefixNodes []int) error
		walkUpstream = func(currFwdID int, prefixFwds []int, prefixNodes []int) error {
			if len(prefixFwds) > maxChainDepth {
				return common.NewError("转发链路跳数超过上限（最多 16 跳），请检查是否存在环路")
			}
			parents := upstreamByTargetFwd[currFwdID]
			if len(parents) == 0 {
				revNodes := slices.Clone(prefixNodes)
				slices.Reverse(revNodes)
				combinedNodes := append(revNodes, downstreamNodes...)
				return checkFullPathNodes(combinedNodes, terminalNodeID)
			}
			for _, pid := range parents {
				pFwd, ok := fwdsByID[pid]
				if !ok {
					continue
				}
				if seenDownFwds[pid] || slices.Contains(prefixFwds, pid) {
					revNodes := slices.Clone(append(prefixNodes, pFwd.RelayNodeID))
					slices.Reverse(revNodes)
					combinedNodes := append(revNodes, downstreamNodes...)
					return common.NewError("检测到环形转发链路（", formatNodeChain(combinedNodes), "），禁止创建循环转发")
				}
				if err := walkUpstream(pid, append(prefixFwds, pid), append(prefixNodes, pFwd.RelayNodeID)); err != nil {
					return err
				}
			}
			return nil
		}
		if err := walkUpstream(candidateID, nil, nil); err != nil {
			return err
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
	var targetForwardID *int
	targetHost := strings.TrimSpace(in.TargetHost)
	targetPort := in.TargetPort
	targetHostCustom := false
	externalLink := strings.TrimSpace(in.ExternalLink)

	hasTargetInbound := in.TargetInboundID != nil && *in.TargetInboundID > 0
	hasTargetForward := in.TargetForwardID != nil && *in.TargetForwardID > 0
	if hasTargetInbound && hasTargetForward {
		return nil, common.NewError("转发目标不能同时关联节点入站和已有转发规则")
	}

	if hasTargetInbound {
		externalLink = ""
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
		if in.TargetHostCustom != nil && !*in.TargetHostCustom {
			if epErr != nil {
				return nil, epErr
			}
			targetHost = autoHost
			targetHostCustom = false
		} else if targetHost == "" {
			if epErr != nil {
				return nil, epErr
			}
			targetHost = autoHost
			targetHostCustom = false
		} else {
			normHost, hErr := normalizeForwardTargetHost(targetHost)
			if hErr != nil {
				return nil, hErr
			}
			targetHost = normHost
			if epErr != nil || !strings.EqualFold(targetHost, autoHost) || (in.TargetHostCustom != nil && *in.TargetHostCustom) {
				targetHostCustom = true
			}
		}
		if targetPort <= 0 {
			targetPort = autoPort
		}
	} else if hasTargetForward {
		externalLink = ""
		tfID := *in.TargetForwardID
		targetForwardID = &tfID
		var tf model.Forward
		if err := db.Where("id = ?", tfID).First(&tf).Error; err != nil {
			return nil, common.NewError("目标转发规则不存在")
		}
		var tfRelayNode *model.Node
		if tf.RelayNodeID > 0 {
			var rn model.Node
			if err := db.Where("id = ?", tf.RelayNodeID).First(&rn).Error; err == nil {
				tfRelayNode = &rn
			}
		}
		autoHost, autoPort, epErr := resolveForwardTargetEndpoint(&tf, tfRelayNode)
		if in.TargetHostCustom != nil && !*in.TargetHostCustom {
			if epErr != nil {
				return nil, epErr
			}
			targetHost = autoHost
			targetHostCustom = false
		} else if targetHost != "" && (epErr != nil || (in.TargetHostCustom != nil && *in.TargetHostCustom) || (existing == nil && !strings.EqualFold(targetHost, autoHost)) || (existing != nil && (existing.TargetHostCustom || targetHost != existing.TargetHost) && !strings.EqualFold(targetHost, autoHost))) {
			normHost, hErr := normalizeForwardTargetHost(targetHost)
			if hErr != nil {
				return nil, hErr
			}
			targetHost = normHost
			targetHostCustom = true
		} else if epErr == nil {
			targetHost = autoHost
			targetHostCustom = false
		} else {
			if targetHost == "" {
				return nil, epErr
			}
			normHost, hErr := normalizeForwardTargetHost(targetHost)
			if hErr != nil {
				return nil, hErr
			}
			targetHost = normHost
			targetHostCustom = true
		}
		if autoPort > 0 {
			targetPort = autoPort
		}
	} else {
		if externalLink != "" {
			parsedExt, extErr := ParseExternalProxyURI(externalLink)
			if extErr != nil {
				return nil, extErr
			}
			if targetHost == "" && parsedExt.Host != "" {
				targetHost = parsedExt.Host
			}
			if targetPort <= 0 && parsedExt.Port > 0 {
				targetPort = parsedExt.Port
			}
		}
		normHost, hErr := normalizeForwardTargetHost(targetHost)
		if hErr != nil {
			return nil, hErr
		}
		targetHost = normHost
	}

	candID := 0
	if existing != nil {
		candID = existing.Id
	}
	if err := validateForwardNoCycle(db, candID, in.RelayNodeID, targetInboundID, targetForwardID); err != nil {
		return nil, err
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
		if relayNode.IsExternal() {
			return nil, common.NewError("自定义前置机必须填写已配置的转发监听端口（1–65535）")
		}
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
	forceDirectSub := false
	if existing != nil {
		enable = existing.Enable
		forceDirectSub = existing.ForceDirectSub
	}
	if in.Enable != nil {
		enable = *in.Enable
	}
	if in.ForceDirectSub != nil {
		forceDirectSub = *in.ForceDirectSub
	}
	totalBytes := max(int64(0), in.TotalBytes)
	expiryTime := max(int64(0), in.ExpiryTime)
	if relayNode.IsExternal() {
		totalBytes = 0
		expiryTime = 0
	}

	subSortIndex := 1
	if existing != nil && existing.SubSortIndex >= 1 {
		subSortIndex = existing.SubSortIndex
	}
	if in.SubSortIndex != nil {
		subSortIndex = max(1, *in.SubSortIndex)
	}
	subRemark := strings.TrimSpace(in.SubRemark)

	var up, down int64
	if existing != nil {
		up = existing.Up
		down = existing.Down
	}
	autoDisabled := false
	if !relayNode.IsExternal() {
		autoDisabled = shouldAutoDisableForward(totalBytes, up, down, expiryTime, time.Now().UnixMilli())
	}

	out := &model.Forward{
		RelayNodeID:      in.RelayNodeID,
		ListenPort:       listenPort,
		Network:          network,
		TargetInboundID:  targetInboundID,
		TargetForwardID:  targetForwardID,
		TargetHost:       targetHost,
		TargetPort:       targetPort,
		TargetHostCustom: targetHostCustom,
		ExternalLink:     externalLink,
		SubRemark:        subRemark,
		SubSortIndex:     subSortIndex,
		Remark:           strings.TrimSpace(in.Remark),
		ClientID:         clientID,
		TotalBytes:       totalBytes,
		ExpiryTime:       expiryTime,
		Up:               up,
		Down:             down,
		Enable:           enable,
		ForceDirectSub:   forceDirectSub,
		AutoDisabled:     autoDisabled,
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
			"relay_node_id":      prepared.RelayNodeID,
			"listen_port":        prepared.ListenPort,
			"network":            prepared.Network,
			"target_inbound_id":  prepared.TargetInboundID,
			"target_forward_id":  prepared.TargetForwardID,
			"target_host":        prepared.TargetHost,
			"target_port":        prepared.TargetPort,
			"target_host_custom": prepared.TargetHostCustom,
			"external_link":      prepared.ExternalLink,
			"sub_remark":         prepared.SubRemark,
			"sub_sort_index":     prepared.SubSortIndex,
			"remark":             prepared.Remark,
			"client_id":          prepared.ClientID,
			"total_bytes":        prepared.TotalBytes,
			"expiry_time":        prepared.ExpiryTime,
			"enable":             prepared.Enable,
			"force_direct_sub":   prepared.ForceDirectSub,
			"auto_disabled":      prepared.AutoDisabled,
			"updated_at":         time.Now().UnixMilli(),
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

	if oldRelayNodeID != prepared.RelayNodeID || existing.ListenPort != prepared.ListenPort {
		SyncDependentForwardsEndpoint(ctx, id, prepared.RelayNodeID, prepared.ListenPort)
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
			var relayNode model.Node
			if err := db.Select("id", "mode").Where("id = ?", f.RelayNodeID).First(&relayNode).Error; err == nil && relayNode.IsExternal() {
				res.Skipped = append(res.Skipped, ForwardBulkSkip{Id: id, Reason: "自定义前置机不支持流量额度与到期时间"})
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
			forceSub := f.ForceDirectSub
			hostCustom := f.TargetHostCustom
			sortIdx := f.SubSortIndex
			if _, err := s.Update(ctx, id, ForwardFormInput{
				RelayNodeID:      f.RelayNodeID,
				ListenPort:       f.ListenPort,
				Network:          f.Network,
				TargetInboundID:  f.TargetInboundID,
				TargetForwardID:  f.TargetForwardID,
				TargetHost:       f.TargetHost,
				TargetPort:       f.TargetPort,
				TargetHostCustom: &hostCustom,
				ExternalLink:     f.ExternalLink,
				SubRemark:        f.SubRemark,
				SubSortIndex:     &sortIdx,
				Remark:           f.Remark,
				ClientID:         f.ClientID,
				TotalBytes:       nextTotal,
				ExpiryTime:       nextExpiry,
				Enable:           &en,
				ForceDirectSub:   &forceSub,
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
				if targetNode.IsExternal() {
					allocated, allocErr := allocateForwardListenPort(in.TargetRelayNodeID, f.Network)
					if allocErr != nil {
						res.Skipped = append(res.Skipped, ForwardBulkSkip{Id: id, Reason: allocErr.Error()})
						continue
					}
					nextPort = allocated
				} else {
					nextPort = 0
				}
			}
			en := f.Enable
			forceSub := f.ForceDirectSub
			hostCustom := f.TargetHostCustom
			sortIdx := f.SubSortIndex
			if _, err := s.Update(ctx, id, ForwardFormInput{
				RelayNodeID:      in.TargetRelayNodeID,
				ListenPort:       nextPort,
				Network:          f.Network,
				TargetInboundID:  f.TargetInboundID,
				TargetForwardID:  f.TargetForwardID,
				TargetHost:       f.TargetHost,
				TargetPort:       f.TargetPort,
				TargetHostCustom: &hostCustom,
				ExternalLink:     f.ExternalLink,
				SubRemark:        f.SubRemark,
				SubSortIndex:     &sortIdx,
				Remark:           f.Remark,
				ClientID:         f.ClientID,
				TotalBytes:       f.TotalBytes,
				ExpiryTime:       f.ExpiryTime,
				Enable:           &en,
				ForceDirectSub:   &forceSub,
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

	const maxHops = 16
	hops := []model.Forward{fwd}
	visited := map[int]bool{fwd.Id: true}
	var terminalInboundID int
	var terminalExternalFwd *model.Forward
	var scopedClientID *int
	if fwd.ClientID != nil && *fwd.ClientID > 0 {
		cid := *fwd.ClientID
		scopedClientID = &cid
	}

	curr := fwd
	for depth := 0; depth < maxHops; depth++ {
		if curr.TargetInboundID != nil && *curr.TargetInboundID > 0 {
			terminalInboundID = *curr.TargetInboundID
			break
		}
		if curr.TargetForwardID != nil && *curr.TargetForwardID > 0 {
			nextID := *curr.TargetForwardID
			if visited[nextID] {
				return []ForwardShareLink{}, nil
			}
			visited[nextID] = true
			var nextFwd model.Forward
			if err := db.Where("id = ?", nextID).First(&nextFwd).Error; err != nil {
				return []ForwardShareLink{}, nil
			}
			if nextFwd.ClientID != nil && *nextFwd.ClientID > 0 {
				if scopedClientID != nil && *scopedClientID != *nextFwd.ClientID {
					return []ForwardShareLink{}, nil
				}
				cid := *nextFwd.ClientID
				scopedClientID = &cid
			}
			hops = append(hops, nextFwd)
			curr = nextFwd
			continue
		}
		if strings.TrimSpace(curr.ExternalLink) != "" {
			termCopy := curr
			terminalExternalFwd = &termCopy
		}
		break
	}

	if terminalInboundID <= 0 && terminalExternalFwd == nil {
		return []ForwardShareLink{}, nil
	}

	var relayNode model.Node
	if err := db.Where("id = ?", fwd.RelayNodeID).First(&relayNode).Error; err != nil {
		return nil, err
	}

	hopNodeIDs := make([]int, 0, len(hops)+1)
	for _, h := range hops {
		if h.RelayNodeID > 0 {
			hopNodeIDs = append(hopNodeIDs, h.RelayNodeID)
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

	if terminalExternalFwd != nil {
		nodesByID := make(map[int]*model.Node, len(hopNodeIDs))
		if len(hopNodeIDs) > 0 {
			var nodes []model.Node
			if db.Where("id IN ?", hopNodeIDs).Find(&nodes).Error == nil {
				for i := range nodes {
					nodesByID[nodes[i].Id] = &nodes[i]
				}
			}
		}
		parsedExt, pErr := ParseExternalProxyURI(terminalExternalFwd.ExternalLink)
		if pErr != nil {
			return []ForwardShareLink{}, nil
		}
		hopNames := make([]string, 0, len(hops))
		for _, h := range hops {
			if n := nodesByID[h.RelayNodeID]; n != nil && strings.TrimSpace(n.Name) != "" {
				hopNames = append(hopNames, strings.TrimSpace(n.Name))
			} else {
				hopNames = append(hopNames, fmt.Sprintf("#%d", h.RelayNodeID))
			}
		}
		remark := strings.TrimSpace(fwd.SubRemark)
		if remark == "" {
			termLabel := strings.TrimSpace(terminalExternalFwd.Remark)
			if termLabel == "" {
				termLabel = parsedExt.Remark
			}
			if termLabel == "" {
				termLabel = terminalExternalFwd.TargetHost
			}
			remark = composeExternalChainSubRemark(hopNames, termLabel)
		}
		uri, rErr := RewriteExternalProxyURI(terminalExternalFwd.ExternalLink, relayHost, fwd.ListenPort, remark)
		if rErr != nil || strings.TrimSpace(uri) == "" {
			return []ForwardShareLink{}, nil
		}
		ownerID := 0
		ownerLabel := "全部订阅用户（保持外部原凭据）"
		if scopedClientID != nil && *scopedClientID > 0 {
			ownerID = *scopedClientID
			var rec model.ClientRecord
			if db.Select("id", "email").Where("id = ?", ownerID).First(&rec).Error == nil && rec.Email != "" {
				ownerLabel = rec.Email
			}
		}
		return []ForwardShareLink{
			{
				ClientID:    ownerID,
				ClientEmail: ownerLabel,
				Remark:      remark,
				Link:        uri,
			},
		}, nil
	}

	var ib model.Inbound
	if err := db.Where("id = ?", terminalInboundID).First(&ib).Error; err != nil {
		return []ForwardShareLink{}, nil
	}
	landingID := database.LocalNodeID()
	if ib.NodeID != nil && *ib.NodeID > 0 {
		landingID = *ib.NodeID
	}
	if landingID > 0 {
		hopNodeIDs = append(hopNodeIDs, landingID)
	}
	nodesByID := make(map[int]*model.Node, len(hopNodeIDs))
	if len(hopNodeIDs) > 0 {
		var nodes []model.Node
		if db.Where("id IN ?", hopNodeIDs).Find(&nodes).Error == nil {
			for i := range nodes {
				nodesByID[nodes[i].Id] = &nodes[i]
			}
		}
	}
	landingNode := nodesByID[landingID]

	hopNames := make([]string, 0, len(hops))
	for _, h := range hops {
		if n := nodesByID[h.RelayNodeID]; n != nil && strings.TrimSpace(n.Name) != "" {
			hopNames = append(hopNames, strings.TrimSpace(n.Name))
		} else {
			hopNames = append(hopNames, fmt.Sprintf("#%d", h.RelayNodeID))
		}
	}
	remark := strings.TrimSpace(fwd.SubRemark)
	if remark == "" {
		remark = composeChainSubRemark(hopNames, landingNode, &ib)
	}

	var links []model.ClientInbound
	q := db.Where("inbound_id = ?", ib.Id)
	if scopedClientID != nil && *scopedClientID > 0 {
		q = q.Where("client_id = ?", *scopedClientID)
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
	if err != nil || node == nil || node.QuotaExceeded || node.IsExternal() {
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
	if err != nil || node == nil || node.QuotaExceeded || node.IsExternal() {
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
	if err != nil || node == nil || node.IsExternal() {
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
	if err != nil || node == nil || node.IsLocal() || node.IsExternal() {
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
	normHost, err := normalizeForwardTargetHost(newPublicHost)
	if err != nil {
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
	_ = q.Where("share_addr_strategy <> 'custom' OR share_addr = ''").Pluck("id", &inboundIDs).Error

	var relayFwdIDs []int
	_ = db.Model(&model.Forward{}).Select("id").Where("relay_node_id = ?", landingNodeID).Pluck("id", &relayFwdIDs).Error

	if len(inboundIDs) == 0 && len(relayFwdIDs) == 0 {
		return
	}

	var forwards []model.Forward
	fq := db.Where("target_host <> ? AND COALESCE(target_host_custom, ?) = ?", normHost, false, false)
	switch {
	case len(inboundIDs) > 0 && len(relayFwdIDs) > 0:
		fq = fq.Where("target_inbound_id IN ? OR target_forward_id IN ?", inboundIDs, relayFwdIDs)
	case len(inboundIDs) > 0:
		fq = fq.Where("target_inbound_id IN ?", inboundIDs)
	default:
		fq = fq.Where("target_forward_id IN ?", relayFwdIDs)
	}
	if err := fq.Find(&forwards).Error; err != nil || len(forwards) == 0 {
		return
	}
	fwdIDs := make([]int, 0, len(forwards))
	dirtyRelays := make(map[int]struct{})
	for _, f := range forwards {
		fwdIDs = append(fwdIDs, f.Id)
		dirtyRelays[f.RelayNodeID] = struct{}{}
	}
	nodeSvc := &NodeService{}
	fwdSvc := &ForwardService{}
	_ = db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&model.Forward{}).Where("id IN ?", fwdIDs).Updates(map[string]any{
			"target_host": normHost,
			"updated_at":  time.Now().UnixMilli(),
		}).Error; err != nil {
			return err
		}
		for rid := range dirtyRelays {
			if err := nodeSvc.MarkNodeDirtyTx(tx, rid); err != nil {
				return err
			}
		}
		return nil
	})
	for i := range forwards {
		forwards[i].TargetHost = normHost
		if forwards[i].IsActive() {
			fwdSvc.applyRelayInboundUpdate(ctx, forwards[i].RelayNodeID, forwards[i].InboundTag(), &forwards[i])
		}
	}
	fwdSvc.BroadcastForwardsIfConnected()
}

func SyncDependentForwardsEndpoint(ctx context.Context, targetForwardID int, newRelayNodeID int, newListenPort int) {
	if targetForwardID <= 0 || newRelayNodeID <= 0 || newListenPort < 1 || newListenPort > 65535 {
		return
	}
	db := database.GetDB()
	var relayNode model.Node
	if err := db.Where("id = ?", newRelayNodeID).First(&relayNode).Error; err != nil {
		return
	}
	rawHost := relayNode.EffectivePublicHost()
	normHost := ""
	if rawHost != "" {
		if h, err := normalizeForwardTargetHost(rawHost); err == nil {
			normHost = h
		}
	}

	var dependents []model.Forward
	if err := db.Where("target_forward_id = ?", targetForwardID).Find(&dependents).Error; err != nil || len(dependents) == 0 {
		return
	}
	toUpdate := make([]model.Forward, 0, len(dependents))
	for _, dep := range dependents {
		nextHost := dep.TargetHost
		if !dep.TargetHostCustom && normHost != "" {
			nextHost = normHost
		}
		if nextHost != dep.TargetHost || newListenPort != dep.TargetPort {
			dep.TargetHost = nextHost
			dep.TargetPort = newListenPort
			toUpdate = append(toUpdate, dep)
		}
	}
	if len(toUpdate) == 0 {
		return
	}
	nodeSvc := &NodeService{}
	fwdSvc := &ForwardService{}
	dirtyRelays := make(map[int]struct{})
	_ = db.Transaction(func(tx *gorm.DB) error {
		nowMs := time.Now().UnixMilli()
		for _, dep := range toUpdate {
			if err := tx.Model(&model.Forward{}).Where("id = ?", dep.Id).Updates(map[string]any{
				"target_host": dep.TargetHost,
				"target_port": dep.TargetPort,
				"updated_at":  nowMs,
			}).Error; err != nil {
				return err
			}
			dirtyRelays[dep.RelayNodeID] = struct{}{}
		}
		for rid := range dirtyRelays {
			if err := nodeSvc.MarkNodeDirtyTx(tx, rid); err != nil {
				return err
			}
		}
		return nil
	})
	for i := range toUpdate {
		if toUpdate[i].IsActive() {
			fwdSvc.applyRelayInboundUpdate(ctx, toUpdate[i].RelayNodeID, toUpdate[i].InboundTag(), &toUpdate[i])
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
