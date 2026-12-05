package service

import (
	"fmt"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func configureRequestAutoGroupsTest(t *testing.T) {
	t.Helper()
	originalMax := setting.GetMaxTokenAutoGroups()
	originalAutoGroups := setting.AutoGroups2JsonString()
	originalUsableGroups := setting.UserUsableGroups2JSONString()
	originalRatios := ratio_setting.GroupRatio2JSONString()
	require.NoError(t, setting.UpdateMaxTokenAutoGroups("2"))
	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`["vip","default","svip"]`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP","svip":"SVIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1,"svip":1}`))
	t.Cleanup(func() {
		require.NoError(t, setting.UpdateMaxTokenAutoGroups(fmt.Sprintf("%d", originalMax)))
		require.NoError(t, setting.UpdateAutoGroupsByJsonString(originalAutoGroups))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalRatios))
	})
}

func newRequestAutoGroupsContext() *gin.Context {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	return ctx
}

func TestGetRequestAutoGroupsInheritedListIsNotLimited(t *testing.T) {
	configureRequestAutoGroupsTest(t)
	ctx := newRequestAutoGroupsContext()

	groups := GetRequestAutoGroups(ctx, "default")

	assert.Equal(t, []string{"vip", "default", "svip"}, groups)
}

func TestGetRequestAutoGroupsFiltersBeforeApplyingCurrentLimit(t *testing.T) {
	configureRequestAutoGroupsTest(t)
	ctx := newRequestAutoGroupsContext()
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"revoked", "vip", "default", "svip"})
	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`[]`))

	groups := GetRequestAutoGroups(ctx, "default")

	assert.Equal(t, []string{"vip", "default"}, groups)
	require.NoError(t, setting.UpdateMaxTokenAutoGroups("1"))
	assert.Equal(t, []string{"vip"}, GetRequestAutoGroups(ctx, "default"))
}

func TestGetRequestAutoGroupsDoesNotFallBackAfterPermissionChange(t *testing.T) {
	configureRequestAutoGroupsTest(t)
	ctx := newRequestAutoGroupsContext()
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip"})
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default"}`))

	groups := GetRequestAutoGroups(ctx, "default")

	assert.Empty(t, groups)
}

func TestGetUserGroupRatioAtPrecedence(t *testing.T) {
	origGroupRatio := ratio_setting.GroupRatio2JSONString()
	origGroupGroupRatio := ratio_setting.GroupGroupRatio2JSONString()
	origExprs := billing_setting.GetGroupRatioExprCopy()
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(origGroupRatio))
		require.NoError(t, ratio_setting.UpdateGroupGroupRatioByJSONString(origGroupGroupRatio))
		raw, err := common.Marshal(origExprs)
		require.NoError(t, err)
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
			billing_setting.GroupRatioExprOption: string(raw),
		}))
	})

	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"deepseek":0.2,"tengzi":0.4,"plain":0.5}`))
	require.NoError(t, ratio_setting.UpdateGroupGroupRatioByJSONString(`{"downstream":{"tengzi":0.39}}`))

	const (
		generalExpr    = `weekday("Asia/Shanghai") >= 1 && weekday("Asia/Shanghai") <= 5 && ((hour("Asia/Shanghai") >= 9 && hour("Asia/Shanghai") < 12) || (hour("Asia/Shanghai") >= 14 && hour("Asia/Shanghai") < 18)) ? 0.15 : 0.2`
		downstreamExpr = `weekday("Asia/Shanghai") >= 1 && weekday("Asia/Shanghai") <= 5 && ((hour("Asia/Shanghai") >= 9 && hour("Asia/Shanghai") < 12) || (hour("Asia/Shanghai") >= 14 && hour("Asia/Shanghai") < 18)) ? 0.14 : 0.17`
	)
	exprJSON, err := common.Marshal(map[string]string{
		"deepseek::deepseek-v4.1-flash":             generalExpr,
		"downstream=>deepseek::deepseek-v4.1-flash": downstreamExpr,
		"tengzi::model-x":                           "0.1",
	})
	require.NoError(t, err)
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		billing_setting.GroupRatioExprOption: string(exprJSON),
	}))

	shanghai := time.FixedZone("Asia/Shanghai", 8*3600)
	peak := time.Date(2026, 12, 7, 10, 0, 0, 0, shanghai)    // Monday 10:00
	offPeak := time.Date(2026, 12, 5, 17, 0, 0, 0, shanghai) // Saturday 17:00

	// 1. User-group dynamic rule beats general dynamic rule and base ratio
	assert.InDelta(t, 0.14, GetUserGroupRatioAt("downstream", "deepseek", peak), 1e-9)
	assert.InDelta(t, 0.17, GetUserGroupRatioAt("downstream", "deepseek", offPeak), 1e-9)

	// 2. User-group static special ratio beats general dynamic rule
	assert.InDelta(t, 0.39, GetUserGroupRatioAt("downstream", "tengzi", peak), 1e-9)

	// 3. Normal user sees general dynamic rule
	assert.InDelta(t, 0.15, GetUserGroupRatioAt("default", "deepseek", peak), 1e-9)
	assert.InDelta(t, 0.2, GetUserGroupRatioAt("default", "deepseek", offPeak), 1e-9)

	// 4. Plain group falls back to base ratio
	assert.InDelta(t, 0.5, GetUserGroupRatioAt("downstream", "plain", peak), 1e-9)
}
