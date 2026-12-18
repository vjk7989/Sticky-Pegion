// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package app

import (
	"bytes"
	"image"
	"image/png"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestUploadFileWithoutChannel(t *testing.T) {
	mainHelper.Parallel(t)
	th := Setup(t).InitBasic(t)

	data := []byte("drive spike")
	info, appErr := th.App.UploadFile(th.Context, data, "", "spike.txt")

	t.Run("upload succeeds", func(t *testing.T) {
		require.Nil(t, appErr)
		require.NotNil(t, info)
	})
	require.Nil(t, appErr)

	t.Run("file info has no channel or post", func(t *testing.T) {
		require.Equal(t, "", info.ChannelId)
		require.Equal(t, "", info.PostId)
		require.Equal(t, "nouser", info.CreatorId)
	})

	t.Run("GetFile returns the same bytes", func(t *testing.T) {
		got, err := th.App.GetFile(th.Context, info.Id)
		require.Nil(t, err)
		require.Equal(t, data, got)
	})

	t.Run("not found by file search", func(t *testing.T) {
		results, _, err := th.App.SearchFilesInTeamForUser(th.Context, "spike", th.BasicUser.Id, th.BasicTeam.Id, false, false, 0, 0, 60)
		require.Nil(t, err)
		require.NotNil(t, results)
		require.NotContains(t, results.FileInfos, info.Id)
	})

	t.Run("image upload generates a readable thumbnail", func(t *testing.T) {
		img := image.NewRGBA(image.Rect(0, 0, 2, 2))
		var buf bytes.Buffer
		require.NoError(t, png.Encode(&buf, img))

		imgInfo, err := th.App.UploadFile(th.Context, buf.Bytes(), "", "spike.png")
		require.Nil(t, err)
		require.NotEmpty(t, imgInfo.ThumbnailPath)

		thumb, err := th.App.ReadFile(imgInfo.ThumbnailPath)
		require.Nil(t, err)
		require.NotEmpty(t, thumb)
	})
}
