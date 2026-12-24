// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {useCardLink} from './card_link';
import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';
import Loading from './loading';
import SurveyAnswer from './survey_answer';
import SurveyForm from './survey_form';
import SurveyResultsView from './survey_results';
import SurveyShare from './survey_share';
import {useCurrentTeamId, useCurrentUserId} from './tracker_main';

import {ApiError, closeSurvey, deleteSurvey, getSurvey, getSurveyResults, listSurveys} from '../client';
import {displayName, loadPeople, usePeople} from '../people_store';
import {sp} from '../style_tokens';
import type {Survey, SurveyListItem, SurveyResults, TeamUser} from '../types';

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space12, height: '100%', overflowY: 'auto', padding: sp.space24, background: sp.panelBg, color: sp.text},
    title: {margin: 0, fontSize: sp.fontSize20, fontWeight: 600},
    heading: {margin: 0, fontSize: sp.fontSize14, fontWeight: 600},
    bar: {display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: sp.space8},
    list: {listStyle: 'none', margin: 0, padding: 0},
    item: {display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: sp.space8, padding: `${sp.space8} 0`, borderBottom: `1px solid ${sp.border}`},
    muted: {color: sp.textSecondary, margin: 0},
} satisfies Record<string, React.CSSProperties>;

const errorText = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Something went wrong');

const statusOf = (err: unknown) => (err instanceof ApiError ? err.status : 0);

function linkErrorText(err: unknown): string {
    if (statusOf(err) === 404) {
        return 'This survey no longer exists.';
    }
    return statusOf(err) === 403 ? 'You cannot open this survey.' : errorText(err);
}

type DetailProps = {
    survey: Survey;
    users: TeamUser[];
    authorName: string;
    isAuthor: boolean;
    canManage: boolean;
    onChanged: () => void;
    onClosed: (saved: Survey) => void;
    onDeleted: () => void;
    onShare: () => void;
};

function SurveyDetail({survey, users, authorName, isAuthor, canManage, onChanged, onClosed, onDeleted, onShare}: DetailProps) {
    const [confirming, setConfirming] = useState<'' | 'close' | 'delete'>('');
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const [results, setResults] = useState<SurveyResults | null>(null);
    const [resultsError, setResultsError] = useState('');
    const closed = survey.closed_at > 0;

    // Fetched again with every reload of the survey; a failure keeps the results on screen.
    useEffect(() => {
        let cancelled = false;
        if (isAuthor) {
            getSurveyResults(survey.id).then((loaded) => {
                if (!cancelled) {
                    setResults(loaded);
                    setResultsError('');
                }
            }).catch((err) => {
                if (!cancelled) {
                    setResultsError(errorText(err));
                }
            });
        }
        return () => {
            cancelled = true;
        };
    }, [survey, isAuthor]);

    const act = async (action: () => Promise<void>) => {
        if (pendingRef.current) {
            return;
        }
        pendingRef.current = true;
        setPending(true);
        setError('');
        try {
            await action();
        } catch (err) {
            setError(errorText(err));
            onChanged();
        }
        setConfirming('');
        pendingRef.current = false;
        setPending(false);
    };

    const close = () => act(async () => onClosed(await closeSurvey(survey.id)));

    const remove = () => act(async () => {
        await deleteSurvey(survey.id);
        onDeleted();
    });

    const button = (label: string, onClick: () => void) => (
        <button
            type='button'
            style={control.button}
            disabled={pending}
            onClick={onClick}
        >
            {label}
        </button>
    );

    let answer = (
        <SurveyAnswer
            key={survey.id}
            survey={survey}
            authorName={authorName}
            onAnswered={onChanged}
        />
    );
    if (closed) {
        answer = <p style={styles.muted}>{'This survey is closed.'}</p>;
    } else if (survey.answered) {
        answer = <p style={styles.muted}>{'You have answered this survey.'}</p>;
    }

    return (
        <>
            <h3 style={styles.heading}>{survey.title}</h3>
            {canManage && (
                <div style={styles.bar}>
                    {isAuthor && !closed && button('Share', onShare)}
                    {!closed && confirming !== 'close' && button('Close survey', () => setConfirming('close'))}
                    {!closed && confirming === 'close' && (
                        <>
                            <span>{'Close this survey? This can\'t be undone.'}</span>
                            {button('Confirm close', close)}
                            {button('Keep open', () => setConfirming(''))}
                        </>
                    )}
                    {confirming === 'delete' ? (
                        <>
                            <span>{'Delete this survey and its answers?'}</span>
                            {button('Confirm delete', remove)}
                            {button('Keep survey', () => setConfirming(''))}
                        </>
                    ) : button('Delete survey', () => setConfirming('delete'))}
                </div>
            )}
            <ErrorBanner message={error}/>
            {answer}
            {isAuthor && (
                <>
                    <h3 style={styles.heading}>{'Results'}</h3>
                    <ErrorBanner message={resultsError}/>
                    {!results && !resultsError && <Loading style={styles.muted}/>}
                    {results && (
                        <SurveyResultsView
                            results={results}
                            users={users}
                        />
                    )}
                </>
            )}
        </>
    );
}

const SurveysMain = () => {
    const teamId = useCurrentTeamId();
    const userId = useCurrentUserId();
    const people = usePeople();
    const {cardId: surveyId, openCard, closeCard} = useCardLink(teamId, 'survey');

    const [data, setData] = useState<{teamId: string; list: SurveyListItem[]} | null>(null);
    const [listError, setListError] = useState({teamId: '', message: ''});
    const [listTick, setListTick] = useState(0);
    const [loaded, setLoaded] = useState<Survey | null>(null);
    const [linkError, setLinkError] = useState({id: '', message: ''});
    const [linkTick, setLinkTick] = useState(0); // reloads the survey in the address, also after a failed link
    const [formFor, setFormFor] = useState(''); // the team a new survey is being written for
    const [sharing, setSharing] = useState<{survey: SurveyListItem; justPublished: boolean} | null>(null);

    // A publish that ends after a team switch or after leaving the screen must not touch the address.
    const current = useRef(teamId);
    current.current = teamId;
    useEffect(() => () => {
        current.current = '';
    }, []);

    useEffect(() => {
        if (teamId) {
            loadPeople(teamId).catch(() => {});
        }
    }, [teamId]);

    useEffect(() => {
        let cancelled = false;
        if (teamId) {
            listSurveys(teamId).then((list) => {
                if (!cancelled) {
                    setData({teamId, list});
                    setListError({teamId, message: ''});
                }
            }).catch((err) => {
                if (!cancelled) {
                    setListError({teamId, message: errorText(err)});
                }
            });
        }
        return () => {
            cancelled = true;
        };
    }, [teamId, listTick]);

    useEffect(() => {
        let cancelled = false;
        setLinkError({id: '', message: ''});
        if (surveyId && teamId) {
            getSurvey(surveyId).then((survey) => {
                if (cancelled) {
                    return;
                }
                if (survey.team_id === teamId) {
                    setLoaded(survey);
                } else {
                    setLinkError({id: surveyId, message: 'You cannot open this survey.'});
                }
            }).catch((err) => {
                if (cancelled) {
                    return;
                }
                setLinkError({id: surveyId, message: linkErrorText(err)});

                // Gone or no longer allowed: drop it. Any other failure keeps it on screen.
                if (statusOf(err) === 404 || statusOf(err) === 403) {
                    setLoaded(null);
                    setListTick((n) => n + 1);
                }
            });
        }
        return () => {
            cancelled = true;
        };
    }, [surveyId, teamId, linkTick]);

    const list = data?.teamId === teamId ? data.list : null;
    const shown = loaded && loaded.id === surveyId && loaded.team_id === teamId ? loaded : null;

    const authorName = (id: string) => {
        const user = people.users.find((u) => u.id === id);
        if (user) {
            return displayName(user);
        }
        return people.users.length > 0 ? 'Former member' : 'Someone';
    };

    const reload = () => {
        setListTick((n) => n + 1);
        setLinkTick((n) => n + 1);
    };

    const open = (id: string) => {
        openCard(id);
        setLinkTick((n) => n + 1);
    };

    const published = (saved: Survey) => {
        if (saved.team_id !== current.current) {
            return;
        }
        setFormFor('');
        setLoaded(saved);
        setSharing({survey: saved, justPublished: true});
        open(saved.id);
        setListTick((n) => n + 1);
    };

    const closed = (saved: Survey) => {
        setLoaded((prev) => (prev?.id === saved.id ? {...prev, closed_at: saved.closed_at} : prev));
        reload();
    };

    const deleted = (id: string) => {
        setData((prev) => (prev ? {...prev, list: prev.list.filter((s) => s.id !== id)} : prev));
        setListTick((n) => n + 1);
        closeCard(id);
    };

    return (
        <div style={styles.root}>
            <h2 style={styles.title}>{'Surveys'}</h2>
            <div style={styles.bar}>
                {shown && (
                    <button
                        type='button'
                        style={control.button}
                        onClick={() => {
                            closeCard(shown.id);
                            setListTick((n) => n + 1);
                        }}
                    >
                        {'All surveys'}
                    </button>
                )}
                <button
                    type='button'
                    style={control.buttonPrimary}
                    disabled={!teamId}
                    onClick={() => setFormFor(teamId)}
                >
                    <i className='icon icon-plus'/>{' New survey'}
                </button>
            </div>
            <ErrorBanner message={linkError.id === surveyId && surveyId ? linkError.message : ''}/>
            <ErrorBanner message={listError.teamId === teamId ? listError.message : ''}/>
            {shown && (
                <SurveyDetail
                    key={shown.id}
                    survey={shown}
                    users={people.users}
                    authorName={authorName(shown.created_by)}
                    isAuthor={shown.created_by === userId}
                    canManage={shown.created_by === userId || (people.teamId === teamId && people.canAdmin)}
                    onChanged={reload}
                    onClosed={closed}
                    onDeleted={() => deleted(shown.id)}
                    onShare={() => setSharing({survey: shown, justPublished: false})}
                />
            )}
            {!shown && !list && listError.teamId !== teamId && <Loading style={styles.muted}/>}
            {!shown && list && list.length === 0 && <p style={styles.muted}>{'No surveys yet. Create the first one.'}</p>}
            {!shown && list && list.length > 0 && (
                <ul
                    aria-label='Surveys'
                    style={styles.list}
                >
                    {list.map((s) => (
                        <li
                            key={s.id}
                            style={styles.item}
                        >
                            <button
                                type='button'
                                style={control.button}
                                onClick={() => open(s.id)}
                            >
                                {s.title}
                            </button>
                            <span style={styles.muted}>
                                {[
                                    authorName(s.created_by),
                                    s.closed_at > 0 ? 'Closed' : 'Open',
                                    s.anonymous ? 'Anonymous' : 'Named',
                                    `${s.answer_count} ${s.answer_count === 1 ? 'answer' : 'answers'}`,
                                    ...(s.answered ? ['Answered'] : []),
                                ].join(' · ')}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
            {formFor !== '' && formFor === teamId && (
                <SurveyForm
                    teamId={teamId}
                    onSaved={published}
                    onClose={() => {
                        setFormFor('');
                        setListTick((n) => n + 1);
                    }}
                />
            )}
            {sharing && sharing.survey.team_id === teamId && (
                <SurveyShare
                    key={`share-${sharing.survey.id}`}
                    survey={sharing.survey}
                    justPublished={sharing.justPublished}
                    onClose={() => setSharing(null)}
                />
            )}
        </div>
    );
};

export default SurveysMain;
