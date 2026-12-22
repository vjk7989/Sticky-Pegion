// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useMemo, useRef, useState} from 'react';

import CardBoard from './card_board';
import {cardFormFields, changedCardValues} from './card_fields';
import {useCardLink} from './card_link';
import CardTable from './card_table';
import CardTypeForm from './card_type_form';
import {control} from './controls';
import {ErrorBanner, FormDialog} from './hr_form_dialog';
import type {FormField} from './hr_form_dialog';
import Loading from './loading';
import {useCurrentTeamId} from './tracker_main';

import {ApiError, createCard, deleteCard, deleteCardType, getCard, listCardTypes, listCards, patchCard} from '../client';
import {loadPeople, usePeople} from '../people_store';
import {sp} from '../style_tokens';
import type {Card, CardType, TeamUser} from '../types';

type View = 'table' | 'board';

const NO_CARDS: Card[] = [];

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space12, height: '100%', overflowY: 'auto', padding: sp.space24, background: sp.panelBg, color: sp.text},
    title: {margin: 0, fontSize: sp.fontSize20, fontWeight: 600},
    bar: {display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: sp.space8},
    pressed: {...control.button, background: sp.selected},
    muted: {color: sp.textSecondary},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

const errorText = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Something went wrong');

function linkErrorText(err: unknown): string {
    const status = err instanceof ApiError ? err.status : 0;
    if (status === 404) {
        return 'This card no longer exists.';
    }
    return status === 403 ? 'You cannot open this card.' : errorText(err);
}

const viewKey = (typeId: string) => `wb.cards.view.${typeId}`;

function readView(typeId: string): View {
    try {
        return localStorage.getItem(viewKey(typeId)) === 'board' ? 'board' : 'table';
    } catch {
        return 'table';
    }
}

function formFields(type: CardType, users: TeamUser[], values?: Record<string, string>): FormField[] {
    const stage: FormField[] = type.stages.length > 0 ? [{key: 'stage_id', label: 'Stage', type: 'select', options: type.stages.map((s) => ({value: s.id, label: s.name}))}] : [];
    return [{key: 'title', label: 'Title', type: 'text', required: true, maxLength: 255}, ...stage, ...cardFormFields(type.fields, users, values)];
}

type CardDialogProps = {
    type: CardType;
    card: Card;
    users: TeamUser[];
    onClose: () => void;
    onSaved: (card: Card) => void;
    onDeleted: () => void;
};

function CardDialog({type, card, users, onClose, onSaved, onDeleted}: CardDialogProps) {
    const [confirming, setConfirming] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [error, setError] = useState('');
    const deletingRef = useRef(false);

    const save = async (v: Record<string, string>) => {
        const patch: {title?: string; stage_id?: string; values?: Record<string, string>} = {};
        if (v.title !== card.title) {
            patch.title = v.title;
        }
        if (type.stages.length > 0 && v.stage_id !== card.stage_id) {
            patch.stage_id = v.stage_id;
        }
        const values = changedCardValues(type.fields, card.values, v);
        if (Object.keys(values).length > 0) {
            patch.values = values;
        }
        if (Object.keys(patch).length > 0) {
            onSaved(await patchCard(card.id, patch));
        }
    };

    const remove = async () => {
        if (deletingRef.current) {
            return;
        }
        deletingRef.current = true;
        setDeleting(true);
        setError('');
        try {
            await deleteCard(card.id);
            onDeleted();
        } catch (err) {
            setError(errorText(err));
            deletingRef.current = false;
            setDeleting(false);
        }
    };

    const button = (label: string, onClick: () => void) => (
        <button
            type='button'
            style={control.button}
            disabled={deleting}
            onClick={onClick}
        >
            {label}
        </button>
    );

    return (
        <FormDialog
            title='Edit card'
            fields={formFields(type, users, card.values)}
            initial={{...card.values, title: card.title, stage_id: card.stage_id}}
            submitLabel='Save'
            onSubmit={save}
            onClose={onClose}
            extraActions={
                <>
                    <ErrorBanner message={error}/>
                    {confirming ? (
                        <>
                            <span>{'Delete this card?'}</span>
                            {button('Confirm delete', remove)}
                            {button('Keep card', () => setConfirming(false))}
                        </>
                    ) : button('Delete card', () => setConfirming(true))}
                </>
            }
        />
    );
}

const CardsMain = () => {
    const teamId = useCurrentTeamId();
    const {users} = usePeople();
    const {cardId, openCard, closeCard} = useCardLink(teamId);

    const [typeData, setTypeData] = useState<{teamId: string; types: CardType[]} | null>(null);
    const [typesError, setTypesError] = useState({teamId: '', message: ''});
    const [typesTick, setTypesTick] = useState(0);
    const [selectedId, setSelectedId] = useState('');

    const [cardData, setCardData] = useState<{typeId: string; list: Card[]} | null>(null);
    const [cardsError, setCardsError] = useState({typeId: '', message: ''});
    const [cardsTick, setCardsTick] = useState(0);

    const [linked, setLinked] = useState<Card | null>(null);
    const [linkError, setLinkError] = useState({id: '', message: ''});
    const [linkTick, setLinkTick] = useState(0); // raised by a click, so the card already in the address is fetched again

    const [views, setViews] = useState<Record<string, View>>({});
    const [typeForm, setTypeForm] = useState<{teamId: string; type: CardType | null} | null>(null);
    const [newFor, setNewFor] = useState(''); // the type a new card is being written for
    const [confirmFor, setConfirmFor] = useState(''); // the type waiting for a delete confirmation
    const [actionError, setActionError] = useState({typeId: '', message: ''}); // a failed move or type delete
    const [deleting, setDeleting] = useState(false);
    const deletingRef = useRef(false);

    // Cards shown in their new column while the move is still being saved.
    const [moves, setMoves] = useState<Record<string, string>>({});
    const movingRef = useRef(new Set<string>());

    const types = typeData?.teamId === teamId ? typeData.types : null;
    const type = types?.find((t) => t.id === selectedId) ?? types?.[0];
    const typeId = type?.id ?? '';
    const typeVersion = type?.version ?? 0;
    const list = cardData?.typeId === typeId ? cardData.list : null;
    const typesRef = useRef(types);
    typesRef.current = types;

    const refetch = () => {
        setTypesTick((n) => n + 1);
        setCardsTick((n) => n + 1);
    };

    useEffect(() => {
        if (teamId) {
            loadPeople(teamId).catch(() => {});
        }
    }, [teamId]);

    // Each load drops its reply once a newer one has started; a failure keeps the data on screen.
    useEffect(() => {
        let cancelled = false;
        if (teamId) {
            listCardTypes(teamId).then((loaded) => {
                if (!cancelled) {
                    setTypeData({teamId, types: loaded});

                    // Pins the shown type, so a later reload that sorts another one first does not switch the screen.
                    setSelectedId((prev) => (loaded.some((t) => t.id === prev) ? prev : loaded[0]?.id ?? ''));
                    setTypesError({teamId, message: ''});
                }
            }).catch((err) => {
                if (!cancelled) {
                    setTypesError({teamId, message: errorText(err)});
                }
            });
        }
        return () => {
            cancelled = true;
        };
    }, [teamId, typesTick]);

    useEffect(() => {
        let cancelled = false;
        if (typeId) {
            listCards(typeId).then((loaded) => {
                if (!cancelled) {
                    setCardData({typeId, list: loaded});
                    setCardsError({typeId, message: ''});
                }
            }).catch((err) => {
                if (!cancelled) {
                    setCardsError({typeId, message: errorText(err)});
                }
            });
        }
        return () => {
            cancelled = true;
        };
    }, [typeId, typeVersion, cardsTick]);

    // The card in the address may be of another type than the one shown.
    useEffect(() => {
        let cancelled = false;
        setLinked(null);
        setLinkError({id: '', message: ''});
        if (cardId && teamId) {
            getCard(cardId).then((card) => {
                if (cancelled) {
                    return;
                }
                if (card.team_id !== teamId) {
                    setLinkError({id: cardId, message: 'This card belongs to another team.'});
                    return;
                }
                setLinked(card);
                setSelectedId(card.type_id);

                // A type made after the list was loaded.
                if (typesRef.current && !typesRef.current.some((t) => t.id === card.type_id)) {
                    setTypesTick((n) => n + 1);
                }
            }).catch((err) => {
                if (!cancelled) {
                    setLinkError({id: cardId, message: linkErrorText(err)});
                }
            });
        }
        return () => {
            cancelled = true;
        };
    }, [cardId, teamId, linkTick]);

    const boardCards = useMemo(() => (list ?? NO_CARDS).map((c) => (moves[c.id] ? {...c, stage_id: moves[c.id]} : c)), [list, moves]);

    // Puts a saved card into the list at once, so it stays right even if the refetch fails.
    const applyCard = (card: Card) => {
        setCardData((prev) => (prev?.typeId === card.type_id ? {...prev, list: prev.list.map((c) => (c.id === card.id ? card : c))} : prev));
        setCardsTick((n) => n + 1);
    };

    const removeCard = (id: string) => {
        setCardData((prev) => (prev ? {...prev, list: prev.list.filter((c) => c.id !== id)} : prev));
        setCardsTick((n) => n + 1);
        closeCard(id);
    };

    // A second move of a card waits for the first: it is ignored, so the card cannot end in the wrong column.
    const move = async (card: Card, stageId: string) => {
        if (movingRef.current.has(card.id)) {
            return;
        }
        movingRef.current.add(card.id);
        setMoves((prev) => ({...prev, [card.id]: stageId}));
        setActionError({typeId: '', message: ''});
        try {
            applyCard(await patchCard(card.id, {stage_id: stageId}));
        } catch (err) {
            setActionError({typeId: card.type_id, message: errorText(err)});
            setCardsTick((n) => n + 1);
        }
        movingRef.current.delete(card.id);
        setMoves(({[card.id]: done, ...rest}) => rest); // eslint-disable-line @typescript-eslint/no-unused-vars
    };

    const removeType = async (id: string) => {
        if (deletingRef.current) {
            return;
        }
        deletingRef.current = true;
        setDeleting(true);
        setActionError({typeId: '', message: ''});
        try {
            await deleteCardType(id);
            setTypeData((prev) => (prev ? {...prev, types: prev.types.filter((t) => t.id !== id)} : prev));
        } catch (err) {
            setActionError({typeId: id, message: errorText(err)});
        }
        refetch();
        setConfirmFor('');
        deletingRef.current = false;
        setDeleting(false);
    };

    const openFromList = (card: Card) => {
        openCard(card.id);
        setLinkTick((n) => n + 1);
    };

    const typeSaved = (saved: CardType) => {
        setTypeData((prev) => {
            if (prev?.teamId !== saved.team_id) {
                return prev;
            }
            const known = prev.types.some((t) => t.id === saved.id);
            return {...prev, types: known ? prev.types.map((t) => (t.id === saved.id ? saved : t)) : [...prev.types, saved]};
        });
        setSelectedId(saved.id);
        setTypeForm(null);
        refetch();
    };

    // The form may have been refused because someone else changed the type, so closing it reloads.
    const typeFormClosed = () => {
        setTypeForm(null);
        refetch();
    };

    const openedType = linked && linked.id === cardId && linked.team_id === teamId ? types?.find((t) => t.id === linked.type_id) : undefined;
    const hasStages = Boolean(type && type.stages.length > 0);
    const view: View = type && hasStages ? views[type.id] ?? readView(type.id) : 'table';

    const chooseView = (id: string, v: View) => {
        setViews((prev) => ({...prev, [id]: v}));
        try {
            localStorage.setItem(viewKey(id), v);
        } catch {
            // Storage unavailable: the choice lasts for this session only.
        }
    };

    const button = (label: React.ReactNode, onClick: () => void, style: React.CSSProperties = control.button) => (
        <button
            type='button'
            style={style}
            onClick={onClick}
        >
            {label}
        </button>
    );

    const tab = (id: string, v: View, label: string) => (
        <button
            type='button'
            aria-pressed={view === v}
            style={view === v ? styles.pressed : control.button}
            onClick={() => chooseView(id, v)}
        >
            {label}
        </button>
    );

    return (
        <div style={styles.root}>
            <h2 style={styles.title}>{'Cards'}</h2>
            <ErrorBanner message={linkError.id === cardId && cardId ? linkError.message : ''}/>
            <ErrorBanner message={typesError.teamId === teamId ? typesError.message : ''}/>
            {!types && typesError.teamId !== teamId && <Loading style={styles.muted}/>}
            {types && !type && (
                <>
                    <p style={styles.muted}>{'No card types yet. Create the first one.'}</p>
                    <div style={styles.bar}>
                        {button(<>{icon('plus')}{' New type'}</>, () => setTypeForm({teamId, type: null}), control.buttonPrimary)}
                    </div>
                </>
            )}
            {type && (
                <>
                    <div style={styles.bar}>
                        <select
                            aria-label='Card type'
                            style={control.select}
                            value={type.id}
                            onChange={(e) => setSelectedId(e.target.value)}
                        >
                            {(types ?? []).map((t) => (
                                <option
                                    key={t.id}
                                    value={t.id}
                                >
                                    {t.name}
                                </option>
                            ))}
                        </select>
                        {button(<>{icon('plus')}{' New card'}</>, () => setNewFor(type.id), control.buttonPrimary)}
                        {button('New type', () => setTypeForm({teamId, type: null}))}
                        {button('Edit type', () => setTypeForm({teamId, type}))}
                        {confirmFor === type.id ? (
                            <>
                                <span>{`Delete card type "${type.name}"?`}</span>
                                <button
                                    type='button'
                                    style={control.button}
                                    disabled={deleting}
                                    onClick={() => removeType(type.id)}
                                >
                                    {'Confirm delete'}
                                </button>
                                {button('Keep type', () => setConfirmFor(''))}
                            </>
                        ) : button('Delete type', () => setConfirmFor(type.id))}
                        {hasStages && (
                            <>
                                {tab(type.id, 'table', 'Table')}
                                {tab(type.id, 'board', 'Board')}
                            </>
                        )}
                    </div>
                    <ErrorBanner message={actionError.typeId === type.id ? actionError.message : ''}/>
                    <ErrorBanner message={cardsError.typeId === type.id ? cardsError.message : ''}/>
                    {!list && cardsError.typeId !== type.id && <Loading style={styles.muted}/>}
                    {list && view === 'table' && (
                        <CardTable
                            key={type.id}
                            cardType={type}
                            cards={list}
                            users={users}
                            onOpen={openFromList}
                        />
                    )}
                    {list && view === 'board' && (
                        <CardBoard
                            key={type.id}
                            cardType={type}
                            cards={boardCards}
                            onOpen={openFromList}
                            onMove={move}
                        />
                    )}
                </>
            )}
            {type && newFor === type.id && (
                <FormDialog
                    key={type.id}
                    title='New card'
                    fields={formFields(type, users)}
                    initial={{stage_id: type.stages[0]?.id ?? ''}}
                    submitLabel='Create'
                    onSubmit={async (v) => {
                        await createCard(type.id, {
                            title: v.title,
                            ...(type.stages.length > 0 ? {stage_id: v.stage_id} : {}),
                            values: changedCardValues(type.fields, {}, v),
                        });
                        setCardsTick((n) => n + 1);
                    }}
                    onClose={() => setNewFor('')}
                />
            )}
            {linked && openedType && (
                <CardDialog
                    key={linked.id}
                    type={openedType}
                    card={linked}
                    users={users}
                    onClose={() => closeCard(linked.id)}
                    onSaved={applyCard}
                    onDeleted={() => removeCard(linked.id)}
                />
            )}
            {typeForm && typeForm.teamId === teamId && (
                <CardTypeForm
                    teamId={teamId}
                    cardType={typeForm.type}
                    onSaved={typeSaved}
                    onClose={typeFormClosed}
                />
            )}
        </div>
    );
};

export default CardsMain;
