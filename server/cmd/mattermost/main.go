// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package main

import (
	"os"

	"github.com/stickypigeon/sticky-pigeon/server/cmd/mattermost/commands"
	// Import and register app layer slash commands
	_ "github.com/stickypigeon/sticky-pigeon/server/channels/app/slashcommands"
	// Plugins
	_ "github.com/stickypigeon/sticky-pigeon/server/channels/app/oauthproviders/gitlab"
)

func main() {
	if err := commands.Run(os.Args[1:]); err != nil {
		os.Exit(1)
	}
}
