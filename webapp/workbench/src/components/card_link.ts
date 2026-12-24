// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// The open item in ?card= (or another parameter), with the routing pattern of docs_main.tsx.

import {useEffect, useRef, useState} from 'react';

type BrowserHistory = {listen(cb: () => void): (() => void) | void; replace?: (path: string) => void};

const hostHistory = () => (window as unknown as {WebappUtils?: {browserHistory?: BrowserHistory}}).WebappUtils?.browserHistory;

function listenNavigation(cb: () => void): () => void {
    const history = hostHistory();
    if (typeof history?.listen === 'function') {
        const unlisten = history.listen(cb);
        return typeof unlisten === 'function' ? unlisten : () => {};
    }
    window.addEventListener('popstate', cb);
    return () => window.removeEventListener('popstate', cb);
}

const urlCard = (param: string) => new URLSearchParams(window.location.search).get(param) ?? '';

// Rewrites the parameter without adding a history entry (host history when it works, else replaceState).
function replaceCard(param: string, id: string) {
    const params = new URLSearchParams(window.location.search);
    if (id) {
        params.set(param, id);
    } else {
        params.delete(param);
    }
    const search = params.toString();
    const url = `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`;
    try {
        const history = hostHistory();
        if (typeof history?.replace !== 'function') {
            throw new Error('no host history');
        }
        history.replace(url);
    } catch {
        window.history.replaceState(window.history.state, '', url);
    }
}

export function useCardLink(teamId: string, param = 'card') {
    const [selection, setSelection] = useState({id: urlCard(param), team: teamId}); // the card and the team it was chosen in
    const previousTeam = useRef(teamId);

    // Follows the parameter, including back/forward; a team switch drops the old team's card.
    useEffect(() => {
        if (previousTeam.current && previousTeam.current !== teamId) {
            replaceCard(param, '');
        }
        previousTeam.current = teamId;
        const show = () => setSelection({id: urlCard(param), team: teamId});
        show();
        return listenNavigation(show);
    }, [teamId, param]);

    const openCard = (id: string) => {
        replaceCard(param, id);
        setSelection({id, team: teamId});
    };

    // Only the card still in the address closes: a late save of an earlier card must not close the next one.
    const closeCard = (id: string) => {
        if (urlCard(param) === id) {
            openCard('');
        }
    };

    return {cardId: selection.team === teamId ? selection.id : '', openCard, closeCard};
}
