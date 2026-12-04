package service

import (
	"fmt"
	"html"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

func formatNotifyType(channelId int, status int) string {
	return fmt.Sprintf("%s_%d_%d", dto.NotifyTypeChannelUpdate, channelId, status)
}

func shouldCloseActiveWebSocketsAfterDisable(channelId int) bool {
	channel, err := model.GetChannelById(channelId, true)
	if err != nil {
		common.SysLog(common.LogText("failed to check channel status before closing active websockets: channel_id=%d, error=%v", channelId, err))
		return true
	}
	return channel.Status != common.ChannelStatusEnabled
}

// DisableChannel preserves the synchronous notification behavior for background
// tests and maintenance callers. Relay requests queue notifications separately.
func DisableChannel(channelError types.ChannelError, reason string) {
	if disableChannel(channelError, reason) {
		notifyDisabledChannel(channelError, reason, false)
	}
}

func disableChannel(channelError types.ChannelError, reason string) bool {
	if !channelError.AutoBan {
		return false
	}
	common.SysLog(common.LogText("channel %q (#%d) failed, disabling it, reason: %s", channelError.ChannelName, channelError.ChannelId, common.LocalLogPreview(reason)))
	if !model.UpdateChannelStatus(channelError.ChannelId, channelError.UsingKey, common.ChannelStatusAutoDisabled, reason) {
		return false
	}
	if shouldCloseActiveWebSocketsAfterDisable(channelError.ChannelId) {
		CloseActiveWebSocketsForChannel(channelError.ChannelId, ChannelDisabledCloseReason)
	}
	return true
}

func notifyDisabledChannel(channelError types.ChannelError, reason string, failureThresholdReached bool) {
	render := func(lang string) (string, string) {
		params := map[string]any{"Name": channelError.ChannelName, "Id": channelError.ChannelId, "Reason": reason}
		subject := i18n.Translate(lang, i18n.MsgChannelNotifyDisabledSubject, params)
		if failureThresholdReached {
			params["Name"] = html.EscapeString(channelError.ChannelName)
			params["Reason"] = html.EscapeString(reason)
		}
		return subject, i18n.Translate(lang, i18n.MsgChannelNotifyDisabledContent, params)
	}
	notifyType := formatNotifyType(channelError.ChannelId, common.ChannelStatusAutoDisabled)
	if failureThresholdReached {
		notifyAdmins(notifyType, func(_ int, _ dto.UserSetting) bool { return true }, render, true)
		return
	}
	NotifyChannelWatchers(notifyType, render)
}

func EnableChannel(channelId int, usingKey string, channelName string) {
	success := model.UpdateChannelStatus(channelId, usingKey, common.ChannelStatusEnabled, "")
	if success {
		params := map[string]any{"Name": channelName, "Id": channelId}
		NotifyChannelWatchers(formatNotifyType(channelId, common.ChannelStatusEnabled), func(lang string) (string, string) {
			return i18n.Translate(lang, i18n.MsgChannelNotifyEnabledSubject, params), i18n.Translate(lang, i18n.MsgChannelNotifyEnabledContent, params)
		})
	}
}

func ShouldDisableChannel(err *types.NewAPIError) bool {
	if !common.AutomaticDisableChannelEnabled {
		return false
	}
	if err == nil {
		return false
	}
	if types.IsChannelError(err) {
		return true
	}
	if types.IsSkipRetryError(err) {
		return false
	}
	if operation_setting.ShouldDisableByStatusCode(err.StatusCode) {
		return true
	}

	lowerMessage := strings.ToLower(err.Error())
	search, _ := AcSearch(lowerMessage, operation_setting.AutomaticDisableKeywords, true)
	return search
}

func ShouldEnableChannel(newAPIError *types.NewAPIError, status int) bool {
	if !common.AutomaticEnableChannelEnabled {
		return false
	}
	if newAPIError != nil {
		return false
	}
	if status != common.ChannelStatusAutoDisabled {
		return false
	}
	return true
}
