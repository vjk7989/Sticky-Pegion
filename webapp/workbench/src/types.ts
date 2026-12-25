// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

export type StatusCategory = 'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled';

export type Project = {
    id: string;
    team_id: string;
    identifier: string;
    name: string;
    description: string;
    seq: number;
    created_by: string;
    create_at: number;
    update_at: number;
    delete_at: number;
};

export type Status = {
    id: string;
    project_id: string;
    name: string;
    category: StatusCategory;
    color: string;
    sort_order: number;
};

export type Issue = {
    id: string;
    project_id: string;
    number: number;
    title: string;
    description: string;
    status_id: string;
    priority: number;
    assignee_id: string;
    parent_id: string;
    sort_order: number;
    due_date?: string; // YYYY-MM-DD, or '' when none
    milestone_id?: string;
    component_id?: string;
    sprint_id?: string;
    label_ids?: string[];
    created_by: string;
    create_at: number;
    update_at: number;
    delete_at: number;
};

export type Label = {
    id: string;
    team_id: string;
    name: string;
    color: string;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type Milestone = {
    id: string;
    project_id: string;
    name: string;
    start_at: number;
    target_at: number;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type Component = {
    id: string;
    project_id: string;
    name: string;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type SprintSettings = {
    project_id: string;
    length_weeks: number;
    timezone: string;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type Sprint = {
    id: string;
    project_id: string;
    number: number;
    start_at: number;
    end_at: number;
    closed_at: number; // 0 while open
};

export type ProjectSprints = {settings: SprintSettings | null; items: Sprint[]};

export type ProjectDetail = {
    project: Project;
    statuses: Status[];
    milestones?: Milestone[];
    components?: Component[];
    sprints?: ProjectSprints;
};

export type NewProject = {identifier: string; name: string; description?: string};

export type NewIssue = {
    title: string;
    description?: string;
    status_id: string;
    priority?: number;
    assignee_id?: string;
    parent_id?: string;
    sort_order?: number;
    milestone_id?: string;
    component_id?: string;
    label_ids?: string[];
};

export type IssuePatch = Partial<Omit<NewIssue, 'status_id'> & {status_id: string; due_date: string; sprint_id: string}>;

export type IssueTemplate = {
    id: string;
    project_id: string;
    name: string;
    title: string;
    description: string;
    priority: number;
    label_ids?: string[];
    created_by: string;
    create_at: number;
    update_at: number;
};

export type NewIssueTemplate = {name: string; title?: string; description?: string; priority?: number; label_ids?: string[]};

export type ViewLayout = 'list' | 'board' | 'table';

export type TrackerView = {
    id: string;
    project_id: string;
    user_id: string;
    name: string;
    query: string;
    view: ViewLayout;
    shared: boolean;
    create_at: number;
};

export type NewTrackerView = {name: string; query: string; view: ViewLayout; shared: boolean};

export type IssueBulkPatch = Pick<IssuePatch, 'status_id' | 'priority' | 'assignee_id' | 'milestone_id' | 'component_id' | 'due_date' | 'sprint_id'> & {
    issue_ids: string[];
    add_label_ids?: string[];
    remove_label_ids?: string[];
};

export type IssueFilter = {
    status_id?: string;
    assignee_id?: string;
    parent_id?: string;
    page?: number;
    per_page?: number;
};

export type InboxItem = {
    id: string;
    user_id: string;
    kind: 'mention' | 'reply' | 'issue' | 'doc' | 'event' | 'card' | 'survey';
    team_id: string;
    channel_id: string;
    post_id: string;
    root_id: string;
    activity_id: string;
    actor_id: string;
    snippet: string;
    create_at: number;
    read_at: number;
    activity_kind?: 'created' | 'updated' | 'deleted' | 'comment' | 'invited' | 'cancelled';
    doc_id?: string;
    doc_title?: string;
    issue_key?: string;
    issue_title?: string;
    changes?: unknown;
    event_id?: string;
    event_title?: string;
    event_start_at?: number;
    card_id?: string;
    card_title?: string;
    survey_id?: string;
    survey_title?: string;
};

export type InboxPage = {items: InboxItem[]; unread_count: number};

export type IssueComment = {
    id: string;
    issue_id: string;
    user_id: string;
    message: string;
    create_at: number;
    update_at: number;
};

export type IssueFile = {
    id: string;
    issue_id: string;
    name: string;
    mime_type: string;
    size: number;
    created_by: string;
    create_at: number;
};

// The issue at the other end of a blocked-by link.
export type IssueLink = {
    id: string;
    key: string;
    title: string;
    status_name: string;
    status_category: StatusCategory;
};

export type IssueBlocks = {blocked_by: IssueLink[]; blocking: IssueLink[]};

export type Backlink =
    | {kind: 'post'; post_id: string; channel_id: string; team_id: string; snippet: string; create_at: number} |
    {kind: 'issue'; issue_id: string; key: string; title: string; create_at: number} |
    {kind: 'doc'; doc_id: string; title: string; create_at: number};

export type Teamspace = {
    id: string;
    team_id: string;
    name: string;
    description: string;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type DocMeta = {
    id: string;
    teamspace_id: string;
    team_id: string;
    parent_id: string;
    title: string;
    is_template: boolean;
    sort_order: number;
    version: number;
    created_by: string;
    updated_by: string;
    create_at: number;
    update_at: number;
};

// content is ProseMirror JSON.
export type Doc = DocMeta & {content: unknown};

export type DocVersionMeta = {
    id: string;
    version: number;
    title: string;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type DocVersion = DocVersionMeta & {content: unknown};

export type DocComment = {
    id: string;
    doc_id: string;
    user_id: string;
    message: string;
    create_at: number;
    update_at: number;
};

export type DocNav = {teamspaces: Teamspace[]; docs: DocMeta[]; starred: string[]};

export type Calendar = {
    id: string;
    team_id: string;
    owner_id: string;
    name: string;
    color: string;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type NewCalendar = {name: string; color?: string};

export type CalendarPatch = {name?: string; color?: string};

export type CalendarEvent = {
    id: string;
    calendar_id: string;
    team_id: string;
    title: string;
    description: string;
    location: string;
    start_at: number;
    end_at: number;
    all_day: boolean;
    tz: string;
    rrule: string;
    exdates: number[];
    series_end_at: number;
    visibility: 'team' | 'private';
    issue_id: string;
    participant_ids: string[];
    created_by: string;
    updated_by: string;
    create_at: number;
    update_at: number;
};

export type NewEvent = {
    title: string;
    description?: string;
    location?: string;
    start_at: number;
    end_at: number;
    all_day?: boolean;
    tz: string;
    rrule?: string;
    exdates?: number[];
    visibility?: 'team' | 'private';
    issue_id?: string;
    participant_ids?: string[];
};

// participant_ids and exdates replace the stored lists in full.
export type EventPatch = Partial<NewEvent>;

export type Occurrence = {event_id: string; start_at: number; end_at: number};

export type EventRange = {events: CalendarEvent[]; occurrences: Occurrence[]; truncated: boolean};

export type AssignedIssue = Issue & {key: string};

export type AutocompleteUser = {
    id: string;
    username: string;
    first_name: string;
    last_name: string;
    nickname: string;
};

export type DriveFolder = {
    id: string;
    team_id: string;
    parent_id: string;
    name: string;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type DriveFile = {
    id: string;
    team_id: string;
    folder_id: string;
    name: string;
    mime_type: string;
    size: number;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type DriveListing = {
    folder: DriveFolder | null;
    path: DriveFolder[];
    folders: DriveFolder[];
    files: DriveFile[];
};

export type HRProfile = {
    team_id: string;
    user_id: string;
    title: string;
    department_id: string;
    manager_id: string;
    phone: string;
    location: string;
    start_date: string;
    update_at: number;
};

export type PeopleListing = {
    profiles: HRProfile[];
    can_admin: boolean;
};

export type Department = {
    id: string;
    team_id: string;
    parent_id: string;
    name: string;
    head_user_id: string;
    create_at: number;
    update_at: number;
};

export type ContactKind = 'person' | 'organization';

export type Contact = {
    id: string;
    team_id: string;
    kind: ContactKind;
    name: string;
    organization_id: string;
    title: string;
    email: string;
    phone: string;
    location: string;
    notes: string;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type TimeOffKind = 'vacation' | 'sick' | 'personal' | 'other';

export type TimeOff = {
    id: string;
    team_id: string;
    user_id: string;
    kind: TimeOffKind;
    start_date: string;
    end_date: string;
    note: string;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type TeamUser = {
    id: string;
    username: string;
    first_name: string;
    last_name: string;
    nickname: string;
    position: string;
};

export type HRProfileInput = {
    title: string;
    department_id: string;
    manager_id: string;
    phone: string;
    location: string;
    start_date: string;
};

export type DepartmentInput = {
    name: string;
    parent_id: string;
    head_user_id: string;
};

export type DepartmentPatch = Partial<DepartmentInput>;

export type ContactInput = {
    kind: ContactKind;
    name: string;
    organization_id: string;
    title: string;
    email: string;
    phone: string;
    location: string;
    notes: string;
};

export type ContactPatch = Partial<Omit<ContactInput, 'kind'>>;

export type TimeOffInput = {
    user_id?: string;
    kind: TimeOffKind;
    start_date: string;
    end_date: string;
    note: string;
};

export type TimeOffPatch = Partial<Pick<TimeOffInput, 'kind' | 'start_date' | 'end_date' | 'note'>>;

export type FunnelStage = {
    id: string;
    funnel_id: string;
    name: string;
    position: number;
};

export type Funnel = {
    id: string;
    team_id: string;
    name: string;
    stages: FunnelStage[];
    created_by: string;
    create_at: number;
    update_at: number;
};

export type FunnelInput = {
    name: string;
    stages: Array<{id?: string; name: string}>;
};

export type LeadStatus = 'open' | 'won' | 'lost';

export type Lead = {
    id: string;
    team_id: string;
    funnel_id: string;
    stage_id: string;
    customer_id: string;
    title: string;
    owner_id: string;
    status: LeadStatus;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type LeadInput = {
    title: string;
    funnel_id: string;
    stage_id: string;
    customer_id: string;
    owner_id: string;
    status: LeadStatus;
};

export type LeadPatch = Partial<Pick<LeadInput, 'title' | 'stage_id' | 'customer_id' | 'owner_id' | 'status'>>;

export type VacancyStage = {
    id: string;
    vacancy_id: string;
    name: string;
    position: number;
};

export type VacancyStatus = 'open' | 'closed';

export type Vacancy = {
    id: string;
    team_id: string;
    title: string;
    department_id: string;
    hiring_manager_id: string;
    status: VacancyStatus;
    stages: VacancyStage[];
    created_by: string;
    create_at: number;
    update_at: number;
};

export type VacancyInput = {
    title: string;
    department_id: string;
    hiring_manager_id: string;
    status: VacancyStatus;
    stages: Array<{id?: string; name: string}>;
};

export type ApplicationStatus = 'active' | 'hired' | 'rejected';

export type Application = {
    id: string;
    team_id: string;
    vacancy_id: string;
    stage_id: string;
    candidate_id: string;
    status: ApplicationStatus;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type ApplicationInput = {
    vacancy_id: string;
    candidate_id: string;
    stage_id: string;
    status: ApplicationStatus;
};

export type ApplicationPatch = Partial<Pick<ApplicationInput, 'stage_id' | 'status'>>;

export type ProductCategory = {
    id: string;
    team_id: string;
    name: string;
    create_at: number;
    update_at: number;
};

export type ProductVariant = {
    id: string;
    product_id: string;
    name: string;
    sku: string;
    position: number;
};

export type Product = {
    id: string;
    team_id: string;
    category_id: string;
    name: string;
    variants: ProductVariant[];
    create_at: number;
    update_at: number;
};

export type ProductInput = {
    name: string;
    category_id: string;
    variants: Array<{id?: string; name: string; sku: string}>;
};

export type Room = {
    id: string;
    team_id: string;
    channel_id: string;
    name: string;
    channel_name: string;
    x: number;
    y: number;
    w: number;
    h: number;
    create_at: number;
    update_at: number;
};

export type RoomInput = {
    name: string;
    x: number;
    y: number;
    w: number;
    h: number;
};

export type RoomMove = Omit<RoomInput, 'name'>;

export type TelegramStatus = {enabled: boolean; connected: boolean};

export type GithubStatus = {connected: boolean; repo: string; can_manage: boolean; last_error: string};

export type TimeReport = {
    id: string;
    issue_id: string;
    project_id: string;
    user_id: string;
    work_date: string;
    minutes: number;
    note: string;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type TimeReportView = TimeReport & {can_edit: boolean};

export type IssueTime = {
    estimate_minutes: number;
    reported_minutes: number;
    can_log_for_others: boolean;
    reports: TimeReportView[];
};

export type ProjectTimeRow = TimeReport & {
    issue_number: number;
    issue_title: string;
    issue_estimate_minutes: number;
};

export type ProjectTime = {
    reports: ProjectTimeRow[];
    truncated: boolean;
};

export type TestSuite = {
    id: string;
    project_id: string;
    name: string;
    create_at: number;
    update_at: number;
};

export type TestCase = {
    id: string;
    suite_id: string;
    project_id: string;
    title: string;
    steps: string;
    created_by: string;
    create_at: number;
    update_at: number;
};

export type ProjectTests = {
    suites: TestSuite[];
    cases: TestCase[];
    truncated: boolean;
};

export type TestStatus = 'untested' | 'passed' | 'failed' | 'blocked';

export type TestRunSummary = {
    id: string;
    project_id: string;
    name: string;
    created_by: string;
    create_at: number;
    counts: Record<TestStatus, number>;
};

export type TestResult = {
    id: string;
    run_id: string;
    project_id: string;
    case_id: string;
    suite_name: string;
    case_title: string;
    steps: string;
    status: TestStatus;
    note: string;
    issue_id: string;
    issue_number: number;
    updated_by: string;
    update_at: number;
};

export type TestRunDetail = {
    run: TestRunSummary;
    results: TestResult[];
};

export type DocReleaseStatus = 'review' | 'effective' | 'superseded' | 'rejected' | 'withdrawn' | 'retired';

export type DocRelease = {
    id: string;
    doc_id: string;
    team_id: string;
    number: number;
    status: DocReleaseStatus;
    title: string;
    change_note: string;
    submitted_by: string;
    create_at: number;
    effective_at: number;
    closed_by: string;
    closed_at: number;
    approvers: number;
    approved: number;
    confirmed: number;
    my_action: 'approve' | 'read' | '';
};

export type DocSignoff = {
    user_id: string;
    role: 'approver' | 'reader';
    state: 'pending' | 'approved' | 'rejected' | 'read';
    note: string;
    signed_at: number;
};

export type DocReleaseDetail = {
    release: DocRelease;
    content: unknown;
    signoffs: DocSignoff[];
    usernames: Record<string, string>;
};

export type DocReaders = {
    total: number;
    missing: string[];
    confirmed: DocSignoff[];
    usernames: Record<string, string>;
};

export type CardFieldKind = 'text' | 'number' | 'date' | 'choice' | 'yesno' | 'person' | 'link';

export type CardOption = {
    id: string;
    label: string;
};

export type CardField = {
    id: string;
    label: string;
    kind: CardFieldKind;
    options: CardOption[];
    hidden: boolean;
};

export type CardStage = {
    id: string;
    name: string;
};

export type CardType = {
    id: string;
    team_id: string;
    name: string;
    fields: CardField[];
    stages: CardStage[];
    version: number;
    created_by: string;
    updated_by: string;
    create_at: number;
    update_at: number;
};

// New fields, options and stages have no id yet: the server assigns it.
export type CardTypeInput = {
    name: string;
    fields: Array<Omit<CardField, 'id' | 'options' | 'hidden'> & {id?: string; hidden?: boolean; options?: Array<{id?: string; label: string}>}>;
    stages: Array<{id?: string; name: string}>;
};

export type Card = {
    id: string;
    type_id: string;
    team_id: string;
    title: string;
    stage_id: string;
    values: Record<string, string>;
    created_by: string;
    updated_by: string;
    create_at: number;
    update_at: number;
};

export type SurveyOption = {id: string; label: string};

export type SurveyQuestion = {id: string; text: string; kind: 'one' | 'many' | 'text'; options: SurveyOption[]};

export type Survey = {
    id: string;
    team_id: string;
    title: string;
    questions: SurveyQuestion[];
    anonymous: boolean;
    created_by: string;
    create_at: number;
    closed_at: number;
    answer_count: number;
    answered: boolean;
};

// The team list comes without questions.
export type SurveyListItem = Omit<Survey, 'questions'> & {questions?: SurveyQuestion[]};

export type SurveyInput = {
    title: string;
    anonymous: boolean;
    questions: Array<{text: string; kind: SurveyQuestion['kind']; options?: Array<{label: string}>}>;
};

// Question id to one option id, several option ids, or one text.
export type SurveyAnswers = Record<string, string[]>;

export type SurveyResults = {
    answer_count: number;
    hidden: '' | 'open' | 'few';
    questions: Array<Omit<SurveyQuestion, 'options'> & {
        options: Array<SurveyOption & {count: number; user_ids?: string[]}>;
        texts: Array<{text: string; user_id?: string}>;
    }>;
};

// Host API: the fields the workbench reads from a channel.
export type HostChannel = {id: string; team_id: string; type: 'O' | 'P' | 'D' | 'G'; name: string; display_name: string; delete_at: number};
