// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {listProjects, searchIssues} from '../client';
import {dispatch, useTrackerState} from '../store';
import {sp} from '../style_tokens';
import type {DocMeta, Issue} from '../types';

export type LinkChoice = {href: string; text: string};

type Props = {
    teamId: string;
    teamName: string;
    docs: DocMeta[]; // the team's docs, filtered here by title
    onPick: (choice: LinkChoice) => void;
    onClose: () => void;
};

const MAX_DOCS = 10;
const DEBOUNCE_MS = 250;
const URL_RE = /^https?:\/\/\S+$/i;

const styles = {
    box: {position: 'absolute', zIndex: 20, width: 360, padding: sp.space8, borderRadius: sp.radius4, background: sp.panelBg, color: sp.text, border: `1px solid ${sp.border}`, boxShadow: sp.shadowPopup},
    input: {width: '100%', height: 28, padding: `0 ${sp.space8}`, borderRadius: sp.radius4, border: `1px solid ${sp.border}`, background: 'transparent', color: 'inherit'},
    heading: {margin: `${sp.space8} 0 ${sp.space2}`, fontSize: sp.fontSize11, textTransform: 'uppercase', opacity: 0.7},
    item: {display: 'block', width: '100%', padding: `${sp.space4} ${sp.space8}`, border: 'none', background: 'transparent', color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer', borderRadius: sp.radius4},
    muted: {opacity: 0.7, fontSize: sp.fontSize12, padding: `${sp.space4} ${sp.space8}`},
} satisfies Record<string, React.CSSProperties>;

const DocLinkPicker = ({teamId, teamName, docs, onPick, onClose}: Props) => {
    const {projects} = useTrackerState();
    const [q, setQ] = useState('');
    const [issues, setIssues] = useState<Issue[]>([]);
    const latest = useRef(0); // only the newest issue search may apply
    const query = q.trim();
    const name = encodeURIComponent(teamName);

    // Issue keys need the project identifiers; load them once when the tracker has not.
    useEffect(() => {
        if (!projects.some((p) => p.team_id === teamId)) {
            listProjects(teamId).then((loaded) => dispatch({type: 'projectsLoaded', projects: loaded})).catch(() => {});
        }
    }, [teamId]); // eslint-disable-line react-hooks/exhaustive-deps

    // Issues belong to a team: results of the previous team go away at once, with any search in flight.
    useEffect(() => {
        latest.current += 1;
        setIssues([]);
    }, [teamId]);

    useEffect(() => {
        latest.current += 1;
        const mine = latest.current;
        if (query === '') {
            setIssues([]);
            return undefined;
        }
        const timer = setTimeout(() => {
            searchIssues(teamId, query, 0, 10).then((found) => {
                if (mine === latest.current) {
                    setIssues(found);
                }
            }).catch(() => {
                if (mine === latest.current) {
                    setIssues([]);
                }
            });
        }, DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [query, teamId]);

    const lower = query.toLowerCase();
    const docChoices = query === '' ? [] : docs.filter((d) => d.title.toLowerCase().includes(lower)).slice(0, MAX_DOCS);
    const issueChoices = issues.flatMap((i) => {
        const project = projects.find((p) => p.id === i.project_id);
        return project ? [{key: `${project.identifier}-${i.number}`, title: i.title}] : [];
    });
    const urlChoice = URL_RE.test(query) ? query : '';

    const choices: Array<{id: string; label: string; choice: LinkChoice; group: 'Docs' | 'Issues' | 'URL'}> = [
        ...docChoices.map((d) => ({id: `doc:${d.id}`, label: d.title || 'Untitled', group: 'Docs' as const, choice: {href: `/${name}/docs?doc=${encodeURIComponent(d.id)}`, text: d.title || 'Untitled'}})),
        ...issueChoices.map((i) => ({id: `issue:${i.key}`, label: `${i.key} ${i.title}`, group: 'Issues' as const, choice: {href: `/${name}/tracker?issue=${encodeURIComponent(i.key)}`, text: i.key}})),
        ...(urlChoice ? [{id: 'url', label: `Link to ${urlChoice}`, group: 'URL' as const, choice: {href: urlChoice, text: urlChoice}}] : []),
    ];

    return (
        <div // eslint-disable-line jsx-a11y/no-noninteractive-element-interactions
            role='dialog'
            aria-label='Insert link'
            style={styles.box}
            onKeyDown={(e) => {
                if (e.key === 'Escape') {
                    e.stopPropagation();
                    onClose();
                }
            }}
        >
            <input
                aria-label='Search docs and issues, or paste a URL'
                placeholder='Search docs and issues, or paste a URL'
                style={styles.input}
                value={q}
                ref={(el) => el?.focus()}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' && choices.length > 0) {
                        e.preventDefault();
                        onPick(choices[0].choice);
                    }
                }}
            />
            {query !== '' && choices.length === 0 && <div style={styles.muted}>{'No matches'}</div>}
            {(['Docs', 'Issues', 'URL'] as const).map((group) => {
                const inGroup = choices.filter((c) => c.group === group);
                return inGroup.length === 0 ? null : (
                    <div
                        key={group}
                        role='group'
                        aria-label={group}
                    >
                        <div style={styles.heading}>{group}</div>
                        {inGroup.map((c) => (
                            <button
                                key={c.id}
                                type='button'
                                style={styles.item}
                                onClick={() => onPick(c.choice)}
                            >
                                {c.label}
                            </button>
                        ))}
                    </div>
                );
            })}
        </div>
    );
};

export default DocLinkPicker;
