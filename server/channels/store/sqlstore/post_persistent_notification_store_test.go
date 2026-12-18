// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package sqlstore

import (
	"testing"

	"github.com/stickypigeon/sticky-pigeon/server/channels/store/storetest"
)

func TestPostPersistentNotificationStore(t *testing.T) {
	StoreTestWithSqlStore(t, storetest.TestPostPersistentNotificationStore)
}
