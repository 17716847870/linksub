package model

import (
	"os"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func runStudioDBMatrixSuite(t *testing.T, db *gorm.DB) {
	t.Helper()
	oldDB := DB
	DB = db
	t.Cleanup(func() { DB = oldDB })

	// Run AutoMigrate twice to prove idempotency on fresh and existing schemas.
	require.NoError(t, db.AutoMigrate(&StudioGroup{}, &StudioItem{}, &Task{}, &User{}))
	require.NoError(t, db.AutoMigrate(&StudioGroup{}, &StudioItem{}, &Task{}, &User{}))

	// Create a user for author lookup on Video Plaza.
	require.NoError(t, db.Create(&User{
		Id:          77,
		Username:    "creator77",
		DisplayName: "Creator 77",
		Password:    "hashed-placeholder",
	}).Error)

	// Group creation, update, and counts.
	group, err := CreateStudioGroup(77, "Demo Group", "First desc")
	require.NoError(t, err)
	require.Positive(t, group.ID)

	updatedGroup, err := UpdateStudioGroup(77, group.ID, "Renamed Group", "Second desc")
	require.NoError(t, err)
	assert.Equal(t, "Renamed Group", updatedGroup.Name)

	// Task backing a real Studio video generation.
	require.NoError(t, db.Create(&Task{
		TaskID:   "task_db_1",
		UserId:   77,
		Status:   TaskStatusSuccess,
		Progress: "100%",
	}).Error)
	require.NoError(t, db.Create(&Task{
		TaskID:   "task_db_queued",
		UserId:   77,
		Status:   TaskStatusQueued,
		Progress: "10%",
	}).Error)

	// Item creation, update, favorite filtering, and case-insensitive search.
	item := &StudioItem{
		UserId:        77,
		GroupId:       group.ID,
		Kind:          StudioKindVideo,
		Mode:          "text_to_video",
		Model:         "muse-video",
		Vendor:        "Meta",
		TokenId:       3,
		TokenName:     "Default",
		Prompt:        "White Cranes Over Cloud Sea",
		ParamsJSON:    `{"duration":6}`,
		TaskID:        "task_db_1",
		Status:        StudioStatusSucceeded,
		Progress:      "100%",
		MediaJSON:     `[]`,
		Favorite:      false,
		SharedToPlaza: true,
		SharedAt:      common.GetTimestamp(),
	}
	require.NoError(t, CreateStudioItem(item))
	require.Positive(t, item.ID)

	// Shared image, queued video, and taskless video must NEVER appear in Video Plaza.
	require.NoError(t, CreateStudioItem(&StudioItem{
		UserId:        77,
		GroupId:       0,
		Kind:          StudioKindImage,
		Mode:          "text_to_image",
		Model:         "muse-image",
		Prompt:        "Shared image must be ignored",
		Status:        StudioStatusSucceeded,
		MediaJSON:     `[]`,
		SharedToPlaza: true,
		SharedAt:      common.GetTimestamp(),
	}))
	require.NoError(t, CreateStudioItem(&StudioItem{
		UserId:        77,
		GroupId:       0,
		Kind:          StudioKindVideo,
		Mode:          "text_to_video",
		Model:         "muse-video",
		Prompt:        "Still queued video",
		TaskID:        "task_db_queued",
		Status:        StudioStatusQueued,
		MediaJSON:     `[]`,
		SharedToPlaza: true,
		SharedAt:      common.GetTimestamp(),
	}))
	require.NoError(t, CreateStudioItem(&StudioItem{
		UserId:        77,
		GroupId:       0,
		Kind:          StudioKindVideo,
		Mode:          "text_to_video",
		Model:         "muse-video",
		Prompt:        "Taskless forged video",
		Status:        StudioStatusSucceeded,
		MediaJSON:     `[]`,
		SharedToPlaza: true,
		SharedAt:      common.GetTimestamp(),
	}))

	plazaRes, err := ListSharedStudioVideos(StudioPlazaQuery{
		Keyword:  "cranes",
		Page:     1,
		PageSize: 20,
	})
	require.NoError(t, err)
	assert.Equal(t, int64(1), plazaRes.Total)
	require.Len(t, plazaRes.Items, 1)
	assert.Equal(t, item.ID, plazaRes.Items[0].ID)
	assert.Equal(t, []string{"muse-video"}, plazaRes.AvailableModels)

	authors, err := GetStudioAuthorNames([]int{77})
	require.NoError(t, err)
	assert.Equal(t, "Creator 77", authors[77])

	sharedFound, err := GetSharedStudioVideoById(item.ID)
	require.NoError(t, err)
	assert.Equal(t, item.ID, sharedFound.ID)

	// Non-owner cannot unshare; owner can unshare.
	assert.ErrorIs(t, UnshareStudioVideo(item.ID, 88, false), gorm.ErrRecordNotFound)
	require.NoError(t, UnshareStudioVideo(item.ID, 77, false))
	_, err = GetSharedStudioVideoById(item.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)

	_, err = UpdateStudioItemFields(77, item.ID, map[string]any{"favorite": true})
	require.NoError(t, err)

	groups, defaultCount, totalCount, err := ListStudioGroupsWithCounts(77)
	require.NoError(t, err)
	require.Len(t, groups, 1)
	assert.Equal(t, int64(1), groups[0].ItemCount)
	assert.Equal(t, int64(3), defaultCount)
	assert.Equal(t, int64(4), totalCount)

	found, err := ListStudioItems(StudioItemQuery{
		UserId:       77,
		GroupId:      &group.ID,
		Kind:         StudioKindVideo,
		FavoriteOnly: true,
		Keyword:      "cranes",
		Page:         1,
		PageSize:     20,
	})
	require.NoError(t, err)
	assert.Equal(t, int64(1), found.Total)
	assert.Equal(t, int64(1), found.FavoriteTotal)
	require.Len(t, found.Items, 1)
	assert.Equal(t, item.ID, found.Items[0].ID)

	// Deleting a group moves its items to default group 0 transactionally.
	require.NoError(t, DeleteStudioGroup(77, group.ID))
	reloaded, err := GetStudioItemById(77, item.ID)
	require.NoError(t, err)
	assert.Equal(t, int64(0), reloaded.GroupId)

	// Items older than 7 days (both image and video, even if shared) are hidden immediately and hard-deleted by cleanup.
	expiredAt := common.GetTimestamp() - StudioRetentionSeconds - 60
	expiredImage := &StudioItem{
		UserId:    77,
		GroupId:   0,
		Kind:      StudioKindImage,
		Mode:      "text_to_image",
		Model:     "muse-image",
		Prompt:    "Expired image item",
		Status:    StudioStatusSucceeded,
		MediaJSON: `[]`,
		Favorite:  true,
		CreatedAt: expiredAt,
	}
	expiredVideo := &StudioItem{
		UserId:        77,
		GroupId:       0,
		Kind:          StudioKindVideo,
		Mode:          "text_to_video",
		Model:         "muse-video",
		Prompt:        "Expired shared video item",
		TaskID:        "task_db_1",
		Status:        StudioStatusSucceeded,
		MediaJSON:     `[]`,
		Favorite:      false,
		SharedToPlaza: true,
		SharedAt:      expiredAt,
		CreatedAt:     expiredAt,
	}
	require.NoError(t, CreateStudioItem(expiredImage))
	require.NoError(t, CreateStudioItem(expiredVideo))

	_, err = GetStudioItemById(77, expiredImage.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	_, err = GetSharedStudioVideoById(expiredVideo.ID)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)

	activeList, err := ListStudioItems(StudioItemQuery{UserId: 77, Page: 1, PageSize: 20})
	require.NoError(t, err)
	assert.Equal(t, int64(4), activeList.Total)
	assert.Equal(t, int64(1), activeList.FavoriteTotal)

	deletedExpired, err := DeleteExpiredStudioItems(StudioRetentionCutoff(common.GetTimestamp()), 10)
	require.NoError(t, err)
	assert.Len(t, deletedExpired, 2)

	var remainingCount int64
	require.NoError(t, db.Model(&StudioItem{}).Where("user_id = ?", 77).Count(&remainingCount).Error)
	assert.Equal(t, int64(4), remainingCount)

	// Delete fresh item cleanly.
	_, err = DeleteStudioItem(77, item.ID)
	require.NoError(t, err)
}

func TestStudioModelDatabaseCompatibility(t *testing.T) {
	t.Run("sqlite", func(t *testing.T) {
		db, err := gorm.Open(sqlite.Open("file:studio_matrix_sqlite?mode=memory&cache=shared"), &gorm.Config{})
		require.NoError(t, err)
		runStudioDBMatrixSuite(t, db)
	})

	if dsn := os.Getenv("STUDIO_TEST_MYSQL_DSN"); dsn != "" {
		t.Run("mysql", func(t *testing.T) {
			db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{})
			require.NoError(t, err)
			runStudioDBMatrixSuite(t, db)
		})
	}

	if dsn := os.Getenv("STUDIO_TEST_PG_DSN"); dsn != "" {
		t.Run("postgres", func(t *testing.T) {
			db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
			require.NoError(t, err)
			runStudioDBMatrixSuite(t, db)
		})
	}
}
