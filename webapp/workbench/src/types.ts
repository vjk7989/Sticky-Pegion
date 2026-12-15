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
    milestone_id?: string;
    component_id?: string;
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

export type ProjectDetail = {
    project: Project;
    statuses: Status[];
    milestones?: Milestone[];
    components?: Component[];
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

export type IssuePatch = Partial<Omit<NewIssue, 'status_id'> & {status_id: string}>;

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
    kind: 'mention' | 'reply' | 'issue' | 'doc';
    team_id: string;
    channel_id: string;
    post_id: string;
    root_id: string;
    activity_id: string;
    actor_id: string;
    snippet: string;
    create_at: number;
    read_at: number;
    activity_kind?: 'created' | 'updated' | 'deleted';
    doc_id?: string;
    doc_title?: string;
    issue_key?: string;
    issue_title?: string;
    changes?: unknown;
};

export type InboxPage = {items: InboxItem[]; unread_count: number};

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
