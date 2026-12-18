// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package rules

import (
	_ "github.com/stickypigeon/sticky-pigeon/server/platform/shared/healthcheck/rules/auth"
	_ "github.com/stickypigeon/sticky-pigeon/server/platform/shared/healthcheck/rules/cluster"
	_ "github.com/stickypigeon/sticky-pigeon/server/platform/shared/healthcheck/rules/compliance"
	_ "github.com/stickypigeon/sticky-pigeon/server/platform/shared/healthcheck/rules/database"
	_ "github.com/stickypigeon/sticky-pigeon/server/platform/shared/healthcheck/rules/jobs"
	_ "github.com/stickypigeon/sticky-pigeon/server/platform/shared/healthcheck/rules/license"
	_ "github.com/stickypigeon/sticky-pigeon/server/platform/shared/healthcheck/rules/notifications"
	_ "github.com/stickypigeon/sticky-pigeon/server/platform/shared/healthcheck/rules/platform"
	_ "github.com/stickypigeon/sticky-pigeon/server/platform/shared/healthcheck/rules/search"
	_ "github.com/stickypigeon/sticky-pigeon/server/platform/shared/healthcheck/rules/version"
)
