package controller

import (
	"context"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/mhsanaei/3x-ui/v3/internal/web/agenthub"
	"github.com/mhsanaei/3x-ui/v3/internal/web/runtime"
	"github.com/mhsanaei/3x-ui/v3/internal/web/service"
)

type NodeController struct {
	BaseController
	nodeService    service.NodeService
	serverService  service.ServerService
	settingService service.SettingService
}

func NewNodeController(g *gin.RouterGroup) *NodeController {
	c := &NodeController{}
	c.initRouter(g)
	return c
}

func (a *NodeController) initRouter(g *gin.RouterGroup) {
	g.GET("/list", a.listNodes)
	g.GET("/installCommand/:id", a.getInstallCommand)
	g.GET("/webCert/:id", a.getWebCert)
	g.GET("/xrayVersions", a.getXrayVersions)

	g.POST("/add", a.addNode)
	g.POST("/update/:id", a.updateNode)
	g.POST("/del/:id", a.delNode)
	g.POST("/setEnable/:id", a.setNodeEnable)
	g.POST("/rotateToken/:id", a.rotateToken)
	g.POST("/sync/:id", a.syncNode)
	g.POST("/installXray/:id", a.installNodeXray)
}

type agentNodeFormRequest struct {
	Name    string `json:"name" form:"name"`
	Address string `json:"address" form:"address"`
	Remark  string `json:"remark" form:"remark"`
	Enable  *bool  `json:"enable" form:"enable"`
}

func requestOriginForAgent(c *gin.Context) (hostPort string, isTLS bool) {
	hostPort = strings.TrimSpace(c.Request.Host)
	isTLS = c.Request.TLS != nil
	if isTrustedForwardedRequest(c) {
		if fh := strings.TrimSpace(c.GetHeader("X-Forwarded-Host")); fh != "" {
			if idx := strings.Index(fh, ","); idx >= 0 {
				fh = strings.TrimSpace(fh[:idx])
			}
			hostPort = fh
		}
		if fp := strings.TrimSpace(c.GetHeader("X-Forwarded-Proto")); strings.EqualFold(fp, "https") {
			isTLS = true
		}
	}
	return hostPort, isTLS
}

func (a *NodeController) listNodes(c *gin.Context) {
	nodes, err := a.nodeService.GetAll()
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	jsonObj(c, nodes, nil)
}

func (a *NodeController) addNode(c *gin.Context) {
	var req agentNodeFormRequest
	if err := c.ShouldBind(&req); err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	enable := true
	if req.Enable != nil {
		enable = *req.Enable
	}
	reqHost, reqTLS := requestOriginForAgent(c)
	res, err := a.nodeService.CreateAgentNode(req.Name, req.Address, req.Remark, enable, reqHost, reqTLS)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	jsonMsgObj(c, I18nWeb(c, "pages.nodes.toasts.created"), res, nil)
}

func (a *NodeController) updateNode(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	var req agentNodeFormRequest
	if err := c.ShouldBind(&req); err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	enable := true
	if req.Enable != nil {
		enable = *req.Enable
	}
	updated, err := a.nodeService.UpdateAgentNode(id, req.Name, req.Address, req.Remark, enable)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	jsonMsgObj(c, I18nWeb(c, "pages.nodes.toasts.updated"), updated, nil)
}

func (a *NodeController) delNode(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	if err := a.nodeService.Delete(id); err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	jsonMsgObj(c, I18nWeb(c, "pages.nodes.toasts.deleted"), id, nil)
}

func (a *NodeController) setNodeEnable(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	var req struct {
		Enable bool `json:"enable" form:"enable"`
	}
	if err := c.ShouldBind(&req); err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	if err := a.nodeService.SetEnable(id, req.Enable); err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.updated"), nil)
}

func (a *NodeController) rotateToken(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	reqHost, reqTLS := requestOriginForAgent(c)
	res, err := a.nodeService.RotateAgentToken(id, reqHost, reqTLS)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	jsonMsgObj(c, I18nWeb(c, "pages.nodes.toasts.tokenRotated"), res, nil)
}

func (a *NodeController) getInstallCommand(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	reqHost, reqTLS := requestOriginForAgent(c)
	res, err := a.nodeService.GetAgentInstallInfo(id, reqHost, reqTLS)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	jsonObj(c, res, nil)
}

func (a *NodeController) syncNode(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	hub := agenthub.GetGlobal()
	if hub == nil || !hub.IsOnline(id) {
		_ = a.nodeService.MarkNodeDirty(id)
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.syncQueuedOffline"), nil)
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 25*time.Second)
	defer cancel()
	if err := a.nodeService.SyncAgentNode(ctx, id); err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.synced"), nil)
}

func (a *NodeController) getWebCert(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	node, err := a.nodeService.GetById(id)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	if node.IsAgent() {
		certFile, _ := a.settingService.GetCertFile()
		keyFile, _ := a.settingService.GetKeyFile()
		jsonObj(c, &runtime.WebCertFiles{
			WebCertFile: certFile,
			WebKeyFile:  keyFile,
		}, nil)
		return
	}
	certs, err := a.nodeService.GetWebCertFiles(id)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	jsonObj(c, certs, nil)
}

func (a *NodeController) getXrayVersions(c *gin.Context) {
	versions, err := a.serverService.GetXrayVersionsCached()
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	jsonObj(c, versions, nil)
}

func (a *NodeController) installNodeXray(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	var req struct {
		Version string `json:"version" form:"version"`
	}
	if err := c.ShouldBind(&req); err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 120*time.Second)
	defer cancel()
	updated, err := a.nodeService.UpgradeAgentXray(ctx, id, req.Version)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "somethingWentWrong"), err)
		return
	}
	jsonMsgObj(c, I18nWeb(c, "pages.nodes.toasts.xrayUpgraded"), updated, nil)
}
