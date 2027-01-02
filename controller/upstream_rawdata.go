package controller

import (
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

func GetUpstreamRawDataStatus(c *gin.Context) {
	status := service.GetUpstreamRawDataStatus()
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    status,
	})
}

func UpdateUpstreamRawDataConfig(c *gin.Context) {
	var req service.UpstreamRawDataConfigUpdate
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiError(c, err)
		return
	}
	status, err := service.UpdateUpstreamRawDataConfig(req)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    status,
	})
}

func TestUpstreamRawDataS3(c *gin.Context) {
	var override *service.UpstreamRawDataConfigUpdate
	if c.Request != nil && c.Request.ContentLength != 0 {
		var req service.UpstreamRawDataConfigUpdate
		if err := c.ShouldBindJSON(&req); err != nil {
			common.ApiError(c, err)
			return
		}
		override = &req
	}
	res, err := service.TestUpstreamRawDataS3Connection(c.Request.Context(), override)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{
			"success": false,
			"message": err.Error(),
			"data":    res,
		})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    res,
	})
}

type flushUpstreamRawDataRequest struct {
	DryRun bool `json:"dry_run"`
}

func FlushUpstreamRawData(c *gin.Context) {
	var req flushUpstreamRawDataRequest
	if c.Request != nil && c.Request.ContentLength != 0 {
		if err := c.ShouldBindJSON(&req); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	res, err := service.FlushUpstreamRawDataJSONL(req.DryRun)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    res,
	})
}

func RetryUpstreamRawDataUpload(c *gin.Context) {
	itemID := strings.TrimSpace(c.Param("id"))
	if itemID == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "upload shard id is required",
		})
		return
	}
	var req flushUpstreamRawDataRequest
	if c.Request != nil && c.Request.ContentLength != 0 {
		if err := c.ShouldBindJSON(&req); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	item, err := service.RetryUpstreamRawDataUpload(itemID, req.DryRun)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    item,
	})
}
