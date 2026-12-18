// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package main

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/goccy/go-yaml"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// helperEnv makes the test binary act as the generator: it runs main() with
// the arguments that follow "--" on its command line. This gives a real
// process exit code (for the panic case) without building a second binary.
const helperEnv = "DOCKER_COMPOSE_GENERATOR_HELPER"

func TestMain(m *testing.M) {
	if os.Getenv(helperEnv) == "1" {
		args := os.Args
		for i, a := range args {
			if a == "--" {
				args = args[i+1:]
				break
			}
		}
		os.Args = append([]string{"docker-compose-generator"}, args...)
		main()
		os.Exit(0)
	}
	os.Exit(m.Run())
}

// runGenerator runs the generator in a child process and returns stdout,
// stderr and the exit code.
func runGenerator(t *testing.T, args ...string) (string, string, int) {
	t.Helper()
	cmdArgs := append([]string{"-test.run=^$", "--"}, args...)
	cmd := exec.Command(os.Args[0], cmdArgs...)
	cmd.Env = append(os.Environ(), helperEnv+"=1")
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	code := 0
	if err != nil {
		exitErr, ok := err.(*exec.ExitError)
		require.True(t, ok, "generator did not run: %v", err)
		code = exitErr.ExitCode()
	}
	return stdout.String(), stderr.String(), code
}

type composeService struct {
	Image     string   `yaml:"image"`
	Networks  []string `yaml:"networks"`
	DependsOn []string `yaml:"depends_on"`
	Command   []string `yaml:"command"`
}

type composeFile struct {
	Services map[string]composeService `yaml:"services"`
}

func generate(t *testing.T, args ...string) composeService {
	t.Helper()
	out, stderr, code := runGenerator(t, args...)
	require.Equal(t, 0, code, "generator failed: %s", stderr)
	var f composeFile
	require.NoError(t, yaml.Unmarshal([]byte(out), &f), "output is not YAML:\n%s", out)
	require.Len(t, f.Services, 1, "output must hold exactly one service")
	svc, ok := f.Services["start_dependencies"]
	require.True(t, ok, "service start_dependencies missing:\n%s", out)
	return svc
}

// assertWaitService checks AC1, AC2 and the AC3 escaping rule for one
// start_dependencies service.
func assertWaitService(t *testing.T, svc composeService, wantDeps, wantHostPorts []string) {
	t.Helper()
	assert.Equal(t, "busybox:1.36", svc.Image)
	assert.NotContains(t, svc.Image, "wait-for-dep")
	assert.NotContains(t, svc.Image, "latest")

	require.GreaterOrEqual(t, len(svc.Command), 4, "command: %q", svc.Command)
	assert.Equal(t, "sh", svc.Command[0])
	assert.Equal(t, "-c", svc.Command[1])
	assert.Equal(t, "wait", svc.Command[3], "the $0 placeholder must be 'wait'")
	assertComposeEscaped(t, svc.Command[2])

	assert.Equal(t, wantHostPorts, svc.Command[4:], "host:port list")
	if len(wantDeps) == 0 {
		assert.Empty(t, svc.DependsOn)
	} else {
		assert.Equal(t, wantDeps, svc.DependsOn, "depends_on")
	}
}

// assertComposeEscaped fails unless every "$" in script is written as "$$".
func assertComposeEscaped(t *testing.T, script string) {
	t.Helper()
	assert.Contains(t, script, "$$", "script must escape $ as $$")
	assert.NotContains(t, strings.ReplaceAll(script, "$$", ""), "$",
		"script has a single $ that compose would interpolate: %s", script)
}

func TestGeneratorMultipleArgsKeepOrder(t *testing.T) {
	// Deliberately not alphabetical and not in port-table order.
	args := []string{"redis", "postgres", "otel-collector", "minio", "ingress-sharedsecret"}
	svc := generate(t, args...)
	assertWaitService(t, svc, args, []string{
		"redis:6379", "postgres:5432", "otel-collector:13133", "minio:9000", "ingress-sharedsecret:8090",
	})
	assert.Equal(t, []string{"mm-test"}, svc.Networks)
}

func TestGeneratorEveryPortTableEntry(t *testing.T) {
	ports := map[string]string{
		"postgres": "5432", "minio": "9000", "azurite": "10000", "inbucket": "9001",
		"openldap": "389", "elasticsearch": "9200", "opensearch": "9201", "redis": "6379",
		"dejavu": "1358", "keycloak": "8080", "prometheus": "9090", "grafana": "3000",
		"loki": "3100", "otel-collector": "13133", "ingress-sharedsecret": "8090",
	}
	args := []string{
		"postgres", "minio", "azurite", "inbucket", "openldap", "elasticsearch", "opensearch",
		"redis", "dejavu", "keycloak", "prometheus", "grafana", "loki", "otel-collector",
		"ingress-sharedsecret",
	}
	want := make([]string, 0, len(args))
	for _, a := range args {
		want = append(want, a+":"+ports[a])
	}
	assertWaitService(t, generate(t, args...), args, want)
}

func TestGeneratorSingleArg(t *testing.T) {
	assertWaitService(t, generate(t, "postgres"), []string{"postgres"}, []string{"postgres:5432"})
}

// Zero args: the generator still emits start_dependencies with the bare
// "sh -c <script> wait" command and no depends_on (omitempty drops it). The
// script's loop then has nothing to wait for and exits 0 at once.
func TestGeneratorZeroArgs(t *testing.T) {
	svc := generate(t)
	assertWaitService(t, svc, nil, []string{})
	assert.Len(t, svc.Command, 4)
	assert.Nil(t, svc.DependsOn)

	if _, err := exec.LookPath("sh"); err == nil {
		out, code := runScript(t, unescapeScript(svc.Command[2]), "exit 1")
		assert.Equal(t, 0, code)
		assert.Empty(t, strings.TrimSpace(out))
	}
}

func TestGeneratorUnknownServicePanics(t *testing.T) {
	for _, args := range [][]string{
		{"nosuchservice"},
		{"postgres", "nosuchservice"},
		{"Postgres"},
		{""},
	} {
		t.Run(fmt.Sprintf("%q", args), func(t *testing.T) {
			out, stderr, code := runGenerator(t, args...)
			assert.NotEqual(t, 0, code)
			assert.Contains(t, stderr, "panic: Unknown service "+args[len(args)-1])
			assert.NotContains(t, out, "start_dependencies", "no partial output on panic")
		})
	}
}

// The output is piped to "docker compose", which interpolates "$": every
// shell "$" must be written "$$". Check the raw text too, not only the
// parsed value.
func TestGeneratorOutputEscapesDollar(t *testing.T) {
	out, _, code := runGenerator(t, "postgres", "minio")
	require.Equal(t, 0, code)
	assert.Contains(t, out, `$$@`)
	assert.NotContains(t, strings.ReplaceAll(out, "$$", ""), "$")
	assert.NotContains(t, out, "wait-for-dep")
}

var composeFiles = []string{
	filepath.Join("..", "docker-compose.yml"),
	filepath.Join("..", "..", "docker-compose.yaml"),
}

func TestComposeFilesStartDependencies(t *testing.T) {
	genScript := generate(t, "postgres").Command[2]
	for _, path := range composeFiles {
		t.Run(filepath.ToSlash(path), func(t *testing.T) {
			raw, err := os.ReadFile(path)
			require.NoError(t, err)
			assert.NotContains(t, string(raw), "wait-for-dep")

			// Other services use the map form of depends_on, so read the
			// service names loosely and start_dependencies strictly.
			var f struct {
				Services map[string]any `yaml:"services"`
			}
			require.NoError(t, yaml.Unmarshal(raw, &f))
			_, ok := f.Services["start_dependencies"]
			require.True(t, ok, "start_dependencies missing")
			sdRaw, err := yaml.Marshal(f.Services["start_dependencies"])
			require.NoError(t, err)
			var svc composeService
			require.NoError(t, yaml.Unmarshal(sdRaw, &svc))
			require.NotEmpty(t, svc.DependsOn)
			require.GreaterOrEqual(t, len(svc.Command), 4, "command: %q", svc.Command)

			wantHostPorts := make([]string, 0, len(svc.DependsOn))
			for i, dep := range svc.DependsOn {
				_, isService := f.Services[dep]
				assert.True(t, isService, "depends_on %q is not a service in the file", dep)
				if i+4 < len(svc.Command) {
					// The host must be the depends_on name; the port is taken as is.
					_, port, found := strings.Cut(svc.Command[i+4], ":")
					assert.True(t, found && port != "", "bad host:port %q", svc.Command[i+4])
					wantHostPorts = append(wantHostPorts, dep+":"+port)
				}
			}
			assertWaitService(t, svc, svc.DependsOn, wantHostPorts)
			assert.Equal(t, genScript, svc.Command[2], "compose script must match the generator's")
		})
	}
}

// unescapeScript turns the compose form back into the shell form.
func unescapeScript(script string) string {
	return strings.ReplaceAll(script, "$$", "$")
}

// runScript writes an "nc" stub with the given body first on PATH, then runs
// script with "sh -c script wait hostPorts...". It returns combined output
// and the exit code. The stub logs each call's arguments to $NC_LOG.
func runScript(t *testing.T, script, stubBody string, hostPorts ...string) (string, int) {
	t.Helper()
	dir := t.TempDir()
	logPath := filepath.ToSlash(filepath.Join(dir, "nc.log"))
	stub := "#!/bin/sh\necho \"$@\" >> \"$NC_LOG\"\n" + stubBody + "\n"
	require.NoError(t, os.WriteFile(filepath.Join(dir, "nc"), []byte(stub), 0o755))

	// A script that never gives up must fail the test, not hang it.
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "sh", append([]string{"-c", script, "wait"}, hostPorts...)...)
	cmd.WaitDelay = 2 * time.Second
	cmd.Env = append(os.Environ(),
		"PATH="+dir+string(os.PathListSeparator)+os.Getenv("PATH"),
		"NC_LOG="+logPath,
		"NC_COUNT="+filepath.ToSlash(filepath.Join(dir, "nc.count")),
	)
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	err := cmd.Run()
	require.NoError(t, ctx.Err(), "wait script did not finish in 30s; output so far:\n%s", out.String())
	code := 0
	if err != nil {
		exitErr, ok := err.(*exec.ExitError)
		require.True(t, ok, "sh did not run: %v", err)
		code = exitErr.ExitCode()
	}
	return out.String(), code
}

func shortScript(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("sh not found on PATH; the wait script needs a POSIX shell to run")
	}
	script := unescapeScript(generate(t, "postgres").Command[2])
	require.Equal(t, 1, strings.Count(script, "300"), "attempt limit 300 must appear exactly once")
	return strings.Replace(script, "300", "2", 1)
}

func TestWaitScriptTimesOut(t *testing.T) {
	script := shortScript(t)
	out, code := runScript(t, script, "exit 1", "a:1", "b:2")
	assert.Equal(t, 1, code)
	assert.Equal(t, "timeout waiting for a:1", strings.TrimSpace(out),
		"must stop at the first unreachable dependency")
}

func TestWaitScriptAllReachable(t *testing.T) {
	script := shortScript(t)
	out, code := runScript(t, script, "exit 0", "a:1", "b:2")
	assert.Equal(t, 0, code)
	assert.Equal(t, "ok a:1\nok b:2", strings.TrimSpace(strings.ReplaceAll(out, "\r\n", "\n")))
}

func TestWaitScriptSucceedsOnSecondAttempt(t *testing.T) {
	script := shortScript(t)
	stub := `n=$(cat "$NC_COUNT" 2>/dev/null || echo 0); n=$((n+1)); echo "$n" > "$NC_COUNT"; [ "$n" -ge 2 ]`
	out, code := runScript(t, script, stub, "a:1")
	assert.Equal(t, 0, code)
	assert.Equal(t, "ok a:1", strings.TrimSpace(out))
}

// The script must call "nc -w 1 host port" with host and port split at the
// last ":".
func TestWaitScriptNcArguments(t *testing.T) {
	script := shortScript(t)
	out, code := runScript(t, script+`; cat "$NC_LOG"`, "exit 0", "a:1", "otel-collector:13133")
	assert.Equal(t, 0, code)
	lines := strings.Split(strings.TrimSpace(strings.ReplaceAll(out, "\r\n", "\n")), "\n")
	assert.Equal(t, []string{
		"ok a:1", "ok otel-collector:13133",
		"-w 1 a 1", "-w 1 otel-collector 13133",
	}, lines)
}
