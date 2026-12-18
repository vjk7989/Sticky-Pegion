// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

//go:build !production

package testlib

import "github.com/stickypigeon/sticky-pigeon/server/channels/app/password/hashers"

func setupFastTestHasher() {
	hashers.SetTestHasher(hashers.FastTestHasher())
}
