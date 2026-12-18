// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package commands

import (
	"go/build"
	"go/parser"
	"go/token"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/spf13/cobra"
	"github.com/stickypigeon/sticky-pigeon/server/cmd/mmctl/printer"
	"github.com/stretchr/testify/require"
	gomock "go.uber.org/mock/gomock"
)

func makeCreateCmd(t *testing.T, date, start, end string) *cobra.Command {
	cmd := newTestCmd(t, ComplianceExportCreateCmd)
	if date != "" {
		require.NoError(t, cmd.Flags().Set("date", date))
	}
	if start != "" {
		require.NoError(t, cmd.Flags().Set("start", start))
	}
	if end != "" {
		require.NoError(t, cmd.Flags().Set("end", end))
	}
	return cmd
}

// The message export worker reads these keys; pin the literal strings.
func TestComplianceExportJobDataKeysPinned(t *testing.T) {
	require.Equal(t, "batch_start_time", jobDataBatchStartTime)
	require.Equal(t, "job_start_time", jobDataJobStartTime)
	require.Equal(t, "batch_start_id", jobDataBatchStartId)
	require.Equal(t, "job_end_time", jobDataJobEndTime)
	require.Equal(t, "job_start_id", jobDataJobStartId)
	require.Equal(t, "export_type", jobDataExportType)
	require.Equal(t, "initiated_by", jobDataInitiatedBy)
	require.Equal(t, "export_dir", jobDataExportDir)
}

// commandsPackageDir is this package's source directory. The tests that read the package's files
// and its docs cannot rely on the working directory, which differs when CI runs the test binary.
func commandsPackageDir(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	require.True(t, ok, "cannot locate the commands package directory")
	return filepath.Dir(file)
}

// mmctl must not import anything under sticky-pigeon/server/enterprise, with or without
// the `sourceavailable production` tags (AC1). Files are filtered by their
// build constraints for each tag set.
func TestComplianceExportNoEnterpriseImport(t *testing.T) {
	dir := commandsPackageDir(t)
	paths, err := filepath.Glob(filepath.Join(dir, "*.go"))
	require.NoError(t, err)
	files := make([]string, 0, len(paths))
	for _, p := range paths {
		files = append(files, filepath.Base(p))
	}
	require.Contains(t, files, "compliance_export.go", "guard must find the commands package directory")
	for _, tags := range [][]string{nil, {"sourceavailable", "production"}} {
		ctx := build.Default
		ctx.BuildTags = tags
		fset := token.NewFileSet()
		checked := 0
		for _, f := range files {
			if strings.HasSuffix(f, "_test.go") {
				continue
			}
			match, err := ctx.MatchFile(dir, f)
			require.NoError(t, err, f)
			if !match {
				continue
			}
			checked++
			parsed, err := parser.ParseFile(fset, filepath.Join(dir, f), nil, parser.ImportsOnly)
			require.NoError(t, err, f)
			for _, imp := range parsed.Imports {
				p, err := strconv.Unquote(imp.Path.Value)
				require.NoError(t, err)
				require.NotContains(t, p, "/enterprise", "tags %v: %s imports %s", tags, f, p)
			}
		}
		require.NotZero(t, checked, "tags %v", tags)
	}
}

func (s *MmctlUnitTestSuite) TestComplianceExportCreateCmdF() {
	capture := func() (*model.Job, func(any, *model.Job) (*model.Job, *model.Response, error)) {
		got := &model.Job{}
		return got, func(_ any, j *model.Job) (*model.Job, *model.Response, error) {
			*got = *j
			return &model.Job{Id: "job-id"}, &model.Response{}, nil
		}
	}
	baseKeys := func(data model.StringMap, exportType string) {
		s.Equal("mmctl", data["initiated_by"])
		s.Equal(exportType, data["export_type"])
		v, ok := data["batch_start_id"]
		s.True(ok)
		s.Equal("", v)
		v, ok = data["job_start_id"]
		s.True(ok)
		s.Equal("", v)
	}
	timeKeys := []string{"batch_start_time", "job_start_time", "job_end_time", "export_dir"}

	s.Run("both start and end zero omits time and dir keys", func() {
		s.SetupTest()
		printer.Clean()
		got, fn := capture()
		s.client.EXPECT().CreateJob(gomock.Any(), gomock.Any()).DoAndReturn(fn).Times(1)

		err := complianceExportCreateCmdF(s.client, makeCreateCmd(s.T(), "", "", ""), []string{model.ComplianceExportTypeCsv})
		s.Require().NoError(err)
		s.Equal(model.JobTypeMessageExport, got.Type)
		baseKeys(got.Data, model.ComplianceExportTypeCsv)
		s.Len(got.Data, 4)
		for _, k := range timeKeys {
			_, ok := got.Data[k]
			s.False(ok, k)
		}
		s.Require().Len(printer.GetLines(), 1)
		s.Contains(printer.GetLines()[0], "job-id")
	})

	s.Run("both start and end set includes all four time and dir keys", func() {
		s.SetupTest()
		printer.Clean()
		got, fn := capture()
		s.client.EXPECT().CreateJob(gomock.Any(), gomock.Any()).DoAndReturn(fn).Times(1)

		err := complianceExportCreateCmdF(s.client, makeCreateCmd(s.T(), "", "1000", "2000"), []string{model.ComplianceExportTypeActiance})
		s.Require().NoError(err)
		baseKeys(got.Data, model.ComplianceExportTypeActiance)
		s.Len(got.Data, 8)
		s.Equal("1000", got.Data["batch_start_time"])
		s.Equal("1000", got.Data["job_start_time"])
		s.Equal("2000", got.Data["job_end_time"])
		dir := got.Data["export_dir"]
		s.True(strings.HasPrefix(dir, model.ComplianceExportPath+"/"), dir)
		s.True(strings.HasSuffix(dir, "-1000-2000"), dir)
	})

	s.Run("date flag sets both bounds and includes time and dir keys", func() {
		s.SetupTest()
		printer.Clean()
		got, fn := capture()
		s.client.EXPECT().CreateJob(gomock.Any(), gomock.Any()).DoAndReturn(fn).Times(1)

		err := complianceExportCreateCmdF(s.client, makeCreateCmd(s.T(), "2024-12-24 +0000", "", ""), []string{model.ComplianceExportTypeGlobalrelay})
		s.Require().NoError(err)
		baseKeys(got.Data, model.ComplianceExportTypeGlobalrelay)
		s.Len(got.Data, 8)
		s.Equal("1734998400000", got.Data["batch_start_time"])
		s.Equal("1734998400000", got.Data["job_start_time"])
		s.Equal("1735084799999", got.Data["job_end_time"])
	})

	s.Run("only start non-zero is rejected and creates no job", func() {
		s.SetupTest()
		printer.Clean()
		s.client.EXPECT().CreateJob(gomock.Any(), gomock.Any()).Times(0)

		err := complianceExportCreateCmdF(s.client, makeCreateCmd(s.T(), "", "1000", ""), []string{model.ComplianceExportTypeCsv})
		s.Require().Error(err)
		s.Len(printer.GetLines(), 0)
	})

	s.Run("only end non-zero is rejected and creates no job", func() {
		s.SetupTest()
		printer.Clean()
		s.client.EXPECT().CreateJob(gomock.Any(), gomock.Any()).Times(0)

		err := complianceExportCreateCmdF(s.client, makeCreateCmd(s.T(), "", "", "2000"), []string{model.ComplianceExportTypeCsv})
		s.Require().Error(err)
		s.Len(printer.GetLines(), 0)
	})

	s.Run("start equal to end is rejected", func() {
		s.SetupTest()
		printer.Clean()
		s.client.EXPECT().CreateJob(gomock.Any(), gomock.Any()).Times(0)

		err := complianceExportCreateCmdF(s.client, makeCreateCmd(s.T(), "", "1000", "1000"), []string{model.ComplianceExportTypeCsv})
		s.Require().Error(err)
	})

	s.Run("invalid export type is rejected", func() {
		s.SetupTest()
		printer.Clean()
		s.client.EXPECT().CreateJob(gomock.Any(), gomock.Any()).Times(0)

		err := complianceExportCreateCmdF(s.client, makeCreateCmd(s.T(), "", "", ""), []string{""})
		s.Require().EqualError(err, "invalid export type: , must be one of: csv, actiance, globalrelay")
	})

	s.Run("create job error is wrapped", func() {
		s.SetupTest()
		printer.Clean()
		s.client.EXPECT().CreateJob(gomock.Any(), gomock.Any()).
			Return(nil, &model.Response{}, &model.AppError{Message: "boom"}).Times(1)

		err := complianceExportCreateCmdF(s.client, makeCreateCmd(s.T(), "", "", ""), []string{model.ComplianceExportTypeCsv})
		s.Require().EqualError(err, "failed to create compliance export job: boom")
		s.Len(printer.GetLines(), 0)
	})
}
