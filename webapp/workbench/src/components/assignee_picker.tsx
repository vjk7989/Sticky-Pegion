// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {control} from './controls';
import {useTeamPeople} from './issue_comments';

import {displayName} from '../people_store';

type Props = {
    teamId: string;
    value: string; // assignee user id, '' when unassigned
    onChange: (userId: string) => void;
};

const style: React.CSSProperties = {...control.select};

// A select over the team's people. Renders nothing until they are loaded.
const AssigneePicker = ({teamId, value, onChange}: Props) => {
    const {users} = useTeamPeople(teamId);
    if (users.length === 0) {
        return null;
    }
    const options = users.map((u) => ({id: u.id, name: displayName(u)})).sort((a, b) => a.name.localeCompare(b.name));
    return (
        <select
            aria-label='Assignee'
            style={style}
            value={value}
            onChange={(e) => onChange(e.target.value)}
        >
            <option value=''>{'Unassigned'}</option>
            {value !== '' && !users.some((u) => u.id === value) && <option value={value}>{'Former member'}</option>}
            {options.map((o) => (
                <option
                    key={o.id}
                    value={o.id}
                >
                    {o.name}
                </option>
            ))}
        </select>
    );
};

export default AssigneePicker;
