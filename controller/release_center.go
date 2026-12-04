package controller

import (
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

func GetReleaseCenterStatus(c *gin.Context) {
	status := service.GetReleaseCenterStatus(c.Request.Context())
	common.ApiSuccess(c, status)
}

func UpdateReleaseCenterConfig(c *gin.Context) {
	var req service.ReleaseCenterConfigUpdate
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	cfg, err := service.SaveReleaseCenterConfig(req)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, cfg)
}

func RevealReleaseCenterToken(c *gin.Context) {
	token, err := service.GetReleaseCenterGitToken()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"token": token})
}

func PreflightReleaseCenter(c *gin.Context) {
	var req struct {
		Mode string `json:"mode"`
	}
	if c.Request.ContentLength > 0 {
		if err := common.DecodeJson(c.Request.Body, &req); err != nil {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
	}
	result, err := service.RunReleasePreflight(c.Request.Context(), req.Mode)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, result)
}

func BackupReleaseCenterDB(c *gin.Context) {
	info, err := service.TriggerReleaseBackup(c.Request.Context())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, info)
}

func SetReleaseCenterMaintenance(c *gin.Context) {
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	resp, err := service.SetReleaseMaintenanceMode(c.Request.Context(), req.Enabled)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

func DeployReleaseCenter(c *gin.Context) {
	var req service.ReleaseDeployRequest
	if c.Request.ContentLength > 0 {
		if err := common.DecodeJson(c.Request.Body, &req); err != nil {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
	}
	resp, err := service.StartReleaseDeploy(c.Request.Context(), req)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

func RollbackReleaseCenter(c *gin.Context) {
	resp, err := service.StartReleaseRollback(c.Request.Context())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, resp)
}

func GetReleaseCenterJob(c *gin.Context) {
	job, err := service.GetReleaseJob(c.Request.Context(), c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, job)
}
