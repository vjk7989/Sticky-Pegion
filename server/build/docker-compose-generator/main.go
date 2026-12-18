// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package main

import (
	"fmt"
	"os"

	"github.com/goccy/go-yaml"
)

// waitScript waits for every host:port argument to accept a TCP connection,
// trying once a second for at most 300 seconds each. "$$" is how compose
// writes a literal "$".
const waitScript = `for hp in "$$@"; do h=$${hp%:*}; p=$${hp#*:}; i=0; until nc -w 1 "$$h" "$$p" </dev/null >/dev/null 2>&1; do i=$$((i+1)); if [ "$$i" -ge 300 ]; then echo "timeout waiting for $$hp"; exit 1; fi; sleep 1; done; echo "ok $$hp"; done`

type DockerCompose struct {
	Services map[string]*Container `yaml:"services"`
}

type Container struct {
	Command   []string `yaml:"command,omitempty"`
	Image     string   `yaml:"image,omitempty"`
	Network   []string `yaml:"networks,omitempty"`
	DependsOn []string `yaml:"depends_on,omitempty"`
}

func main() {
	validServices := map[string]int{
		"postgres":             5432,
		"minio":                9000,
		"azurite":              10000,
		"inbucket":             9001,
		"openldap":             389,
		"elasticsearch":        9200,
		"opensearch":           9201,
		"redis":                6379,
		"dejavu":               1358,
		"keycloak":             8080,
		"prometheus":           9090,
		"grafana":              3000,
		"loki":                 3100,
		"otel-collector":       13133,
		"ingress-sharedsecret": 8090,
	}
	hostPorts := []string{}
	for _, arg := range os.Args[1:] {
		port, ok := validServices[arg]
		if !ok {
			panic(fmt.Sprintf("Unknown service %s", arg))
		}
		hostPorts = append(hostPorts, fmt.Sprintf("%s:%d", arg, port))
	}

	var dockerCompose DockerCompose
	dockerCompose.Services = map[string]*Container{}
	dockerCompose.Services["start_dependencies"] = &Container{
		Image:     "busybox:1.36",
		Network:   []string{"mm-test"},
		DependsOn: os.Args[1:],
		Command:   append([]string{"sh", "-c", waitScript, "wait"}, hostPorts...),
	}
	resultData, err := yaml.Marshal(dockerCompose)
	if err != nil {
		panic(fmt.Sprintf("Unable to serialize the docker-compose file: %s.", err.Error()))
	}
	fmt.Println(string(resultData))
}
