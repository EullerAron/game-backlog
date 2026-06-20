import { definePlugin, Millennium, IconsModule, callable } from '@steambrew/client';

declare global {
    // Global do cliente Steam que gerencia as colecoes da biblioteca.
    // eslint-disable-next-line no-var
    var collectionStore: any;
}

/* ============================================================================
 *  Game Backlog - status de jogos para a biblioteca da Steam
 *  --------------------------------------------------------------------------
 *  Quatro status por jogo: plan to play, playing, completed, dropped.
 *  A FONTE DA VERDADE sao as proprias colecoes da Steam (uma por status). Assim:
 *   - voce pode marcar em massa usando a multi-selecao nativa da Steam
 *     (Ctrl/Shift + clique-direito -> Adicionar a colecao);
 *   - ou marcar individualmente pelo painel na pagina do jogo.
 *  O plugin LE as colecoes e desenha uma faixa colorida no topo de cada capa.
 * ========================================================================== */

/* Ponte IPC: so para diagnostico (aparece em Millennium -> Logs). */
const LogFront = callable<[{ msg: string }], any>('LogFront');

/* ============================================================================
 *  CONFIGURACAO DOS STATUS
 *  btn    = texto do botao no painel
 *  ribbon = texto da faixa na capa E nome da colecao
 *  bg/fg  = cor de fundo / cor do texto
 * ========================================================================== */
type Status = 'completed' | 'dropped' | 'planned' | 'playing';
const STATUS: Record<Status, { btn: string; ribbon: string; bg: string; fg: string }> = {
    completed: { btn: 'COMPLETED', ribbon: 'COMPLETED', bg: '#1d9e75', fg: '#04342c' },
    playing: { btn: 'PLAYING', ribbon: 'PLAYING', bg: '#2f6db5', fg: '#ffffff' },
    dropped: { btn: 'DROPPED', ribbon: 'DROPPED', bg: '#b03636', fg: '#ffffff' },
    planned: { btn: 'PLAN TO PLAY', ribbon: 'PLAN TO PLAY', bg: '#8250c4', fg: '#ffffff' },
};
// Ordem dos botoes no painel / menu.
const STATUS_ORDER: Status[] = ['planned', 'playing', 'completed', 'dropped'];
// Quando um jogo esta em mais de uma colecao, este e o status que prevalece
// (do mais forte para o mais fraco).
const STATUS_PRIORITY: Status[] = ['completed', 'dropped', 'playing', 'planned'];

/* Liga logs (enviados ao backend, visiveis em Millennium -> Logs). */
const DEBUG = false;
const log = (...a: any[]) => DEBUG && console.log('[Game Backlog]', ...a);

const STYLE_ID = 'gamebacklog-styles';
const BADGE_CLASS = 'gb-badge-el';
const TILE_FLAG = 'data-gb-tile';

/* Mapa appid -> status, derivado das colecoes. */
let statusMap: Record<string, string> = {};
let lastCanonical = '';
let started = false;
const activeDocs: Document[] = [];

/* ---------------------------------------------------------------- estilos -- */
function injectStyles(doc: Document) {
    if (doc.getElementById(STYLE_ID)) return;
    const css = `
.gb-ribbon-top{position:absolute;left:0;right:0;top:0;font-size:10px;font-weight:700;
  letter-spacing:1px;text-align:center;padding:3px 0;z-index:30;pointer-events:none;}
.gb-panel{position:fixed;right:28px;bottom:64px;z-index:99999;display:flex;
  box-shadow:0 4px 14px rgba(0,0,0,.45);border-radius:6px;overflow:hidden;}
.gb-opt{cursor:pointer;border:none;padding:9px 13px;font-size:12px;font-weight:700;
  background:#23344a;color:#aeb9c4;transition:background .15s;}
.gb-opt:hover{background:#2d435e;}
.gb-opt.on-completed{background:#1d9e75;color:#04342c;}
.gb-opt.on-playing{background:#2f6db5;color:#fff;}
.gb-opt.on-dropped{background:#b03636;color:#fff;}
.gb-opt.on-planned{background:#8250c4;color:#fff;}
`;
    const s = doc.createElement('style');
    s.id = STYLE_ID;
    s.textContent = css;
    (doc.head || doc.body).appendChild(s);
}

/* --------------------------------------------------------------- helpers --- */
function appIdFromImageUrl(url: string): string | null {
    if (!url) return null;
    const m = url.match(/(\d+)[\/_]library_600x900/i) || url.match(/librarycache\/(\d+)/i);
    return m ? m[1] : null;
}

/* Le o appid das props internas do React. Versao ESTRITA: so quando ha um
 * objeto "app" (capsula de jogo) perto do elemento — evita cartas e DLCs. */
function appIdFromTileFiber(el: any): string | null {
    try {
        if (!el) return null;
        const key = Object.keys(el).find(
            (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'),
        );
        if (!key) return null;
        let fiber: any = el[key];
        let depth = 0;
        while (fiber && depth < 6) {
            const p = fiber.memoizedProps;
            if (p) {
                const app = p.app || p.appOverview || p.overview;
                if (app && app.appid != null && /^\d+$/.test(String(app.appid))) {
                    return String(app.appid);
                }
            }
            fiber = fiber.return;
            depth++;
        }
    } catch (e) {
        /* ignora */
    }
    return null;
}

/* Versao ampla (qualquer appid nas props) — usada na deteccao da pagina. */
function appIdFromFiber(el: any): string | null {
    try {
        if (!el) return null;
        const key = Object.keys(el).find(
            (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'),
        );
        if (!key) return null;
        let fiber: any = el[key];
        let depth = 0;
        while (fiber && depth < 40) {
            const p = fiber.memoizedProps;
            if (p) {
                const cand =
                    p.appid ?? p.appId ??
                    (p.app && p.app.appid) ??
                    (p.appOverview && p.appOverview.appid) ??
                    (p.overview && p.overview.appid) ??
                    (p.data && p.data.appid);
                if (cand != null && /^\d+$/.test(String(cand))) return String(cand);
            }
            fiber = fiber.return;
            depth++;
        }
    } catch (e) {
        /* ignora */
    }
    return null;
}

function makeBadge(doc: Document, status: string): HTMLElement {
    const s = STATUS[status as Status] || STATUS.completed;
    const d = doc.createElement('div');
    d.classList.add(BADGE_CLASS, 'gb-ribbon-top');
    d.style.background = s.bg;
    d.style.color = s.fg;
    d.textContent = s.ribbon;
    return d;
}

function removeBadge(el: HTMLElement) {
    el.querySelectorAll('.' + BADGE_CLASS).forEach((n) => n.remove());
}

/* ----------------------------------------------- colecoes (fonte da verdade) -- */
function collectionByName(name: string): any {
    if (typeof collectionStore === 'undefined' || !collectionStore) return null;
    try {
        const cols = collectionStore.GetUserCollectionsByName(name);
        return cols && cols.length > 0 ? cols[0] : null;
    } catch (e) {
        return null;
    }
}

async function getOrCreateCollectionId(name: string): Promise<string | null> {
    try {
        const existing = collectionByName(name);
        if (existing) return existing.id ?? existing.m_strId ?? null;
        const c = collectionStore.NewUnsavedCollection(name, undefined, []);
        await c.Save();
        return c.id ?? c.m_strId ?? null;
    } catch (e) {
        log('getOrCreateCollectionId', e);
        return null;
    }
}

/* Escreve: poe o jogo na colecao do status e tira das outras. */
async function setStatus(appid: string, status: string) {
    if (typeof collectionStore === 'undefined' || !collectionStore) return;
    const nApp = Number(appid);
    for (const st of STATUS_ORDER) {
        const name = STATUS[st].ribbon;
        try {
            if (st === status) {
                const id = await getOrCreateCollectionId(name);
                if (id) collectionStore.AddOrRemoveApp([nApp], true, id);
            } else {
                const col = collectionByName(name);
                if (col) {
                    const id = col.id ?? col.m_strId;
                    if (id) collectionStore.AddOrRemoveApp([nApp], false, id);
                }
            }
        } catch (e) {
            log('setStatus', name, e);
        }
    }
}

/* Le: monta o mapa appid->status a partir das colecoes. */
function readStatusFromCollections(): Record<string, string> {
    const map: Record<string, string> = {};
    if (typeof collectionStore === 'undefined' || !collectionStore) return map;
    // do menor para o maior prioridade, para o mais forte sobrescrever
    for (let i = STATUS_PRIORITY.length - 1; i >= 0; i--) {
        const st = STATUS_PRIORITY[i];
        const col = collectionByName(STATUS[st].ribbon);
        if (col && Array.isArray(col.allApps)) {
            for (const app of col.allApps) {
                if (app && app.appid != null) map[String(app.appid)] = st;
            }
        }
    }
    return map;
}

function canonical(map: Record<string, string>): string {
    return Object.keys(map).sort().map((k) => k + ':' + map[k]).join(',');
}

/* Re-le as colecoes e, se algo mudou, repinta todas as janelas. */
function refresh() {
    const novo = readStatusFromCollections();
    const canon = canonical(novo);
    if (canon !== lastCanonical) {
        statusMap = novo;
        lastCanonical = canon;
        activeDocs.forEach((d) => paint(d));
    }
}

/* Esvazia as 4 colecoes (mantendo-as). */
async function clearAll() {
    if (typeof collectionStore === 'undefined' || !collectionStore) return;
    for (const st of STATUS_ORDER) {
        try {
            const col = collectionByName(STATUS[st].ribbon);
            if (col && Array.isArray(col.allApps) && col.allApps.length) {
                const id = col.id ?? col.m_strId;
                const appids = col.allApps.map((a: any) => a.appid);
                if (id) collectionStore.AddOrRemoveApp(appids, false, id);
            }
        } catch (e) {
            log('clearAll', e);
        }
    }
}

/* ------------------------------------------------------- faixa nas capas ----- */
function decorateTiles(doc: Document) {
    doc.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
        const rect = img.getBoundingClientRect();
        if (rect.width < 40 || rect.height < 60 || rect.height <= rect.width) return;

        let appid = appIdFromTileFiber(img) || appIdFromTileFiber(img.parentElement);
        if (!appid) appid = appIdFromImageUrl(img.getAttribute('src') || img.src || '');
        if (!appid) return;

        const host = img.parentElement as HTMLElement | null;
        if (!host) return;

        const status = statusMap[appid] || '';
        const want = status ? appid + ':' + status : '';
        const atual = host.getAttribute(TILE_FLAG) || '';

        if (status && atual !== want) {
            if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
            removeBadge(host);
            host.appendChild(makeBadge(doc, status));
            host.setAttribute(TILE_FLAG, want);
        } else if (!status && atual) {
            removeBadge(host);
            host.removeAttribute(TILE_FLAG);
        }
    });
}

/* ------------------------------------------- appid da pagina de detalhe ----- */
function detectDetailAppId(doc: Document): string | null {
    let best: string | null = null;
    let bestArea = 0;
    doc.querySelectorAll<HTMLElement>('img[src*="library_hero"], [style*="library_hero"]').forEach((n) => {
        if (n.offsetParent === null) return;
        const r = n.getBoundingClientRect();
        if (r.width < 200) return;
        const area = r.width * r.height;
        if (area <= bestArea) return;
        const src = (n as HTMLImageElement).src || n.style.backgroundImage || '';
        const fromFiber = appIdFromFiber(n) || appIdFromFiber(n.parentElement);
        const m = src.match(/(\d+)[\/_]library_hero/i) || src.match(/\/apps\/(\d+)\//i);
        const appid = fromFiber || (m && m[1]);
        if (appid) {
            best = appid;
            bestArea = area;
        }
    });
    return best;
}

/* ---------------------------------------- painel de status na pagina do jogo -- */
async function applyStatus(appid: string, st: Status) {
    const novo = statusMap[appid] === st ? 'none' : st;
    await setStatus(appid, novo);
    statusMap = readStatusFromCollections();
    lastCanonical = canonical(statusMap);
    activeDocs.forEach((d) => paint(d));
}

function syncPanel(doc: Document) {
    const appid = detectDetailAppId(doc);
    let panel = doc.querySelector<HTMLDivElement>('.gb-panel');

    if (!appid) {
        if (panel) panel.remove();
        return;
    }

    if (!panel) {
        panel = doc.createElement('div');
        panel.className = 'gb-panel';
        STATUS_ORDER.forEach((st) => {
            const b = doc.createElement('button');
            b.className = 'gb-opt';
            b.setAttribute('data-status', st);
            b.textContent = STATUS[st].btn;
            b.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                const id = panel!.getAttribute('data-appid');
                if (!id || panel!.dataset.busy === '1') return;
                panel!.dataset.busy = '1';
                try {
                    await applyStatus(id, st);
                } catch (err) {
                    log('erro ao aplicar status', err);
                } finally {
                    panel!.dataset.busy = '0';
                }
            });
            panel!.appendChild(b);
        });
        doc.body.appendChild(panel);
    }

    panel.setAttribute('data-appid', appid);
    const cur = statusMap[appid] || '';
    panel.querySelectorAll<HTMLButtonElement>('.gb-opt').forEach((b) => {
        const st = b.getAttribute('data-status') || '';
        b.className = 'gb-opt' + (cur === st ? ' on-' + st : '');
    });
}

/* ------------------------------------------------------- diagnostico (debug) -- */
function dumpDiagnostics(doc: Document) {
    const send = (s: string) => {
        try { LogFront({ msg: s }); } catch (e) { /* ignora */ }
        console.log(s);
    };
    send('[Game Backlog] === DUMP === status=' +
        Object.keys(statusMap).map((k) => k + ':' + statusMap[k]).join(','));
    send('[Game Backlog] appid detectado da pagina = ' + detectDetailAppId(doc));
    send('[Game Backlog] === FIM ===');
    return 'fim';
}

/* ----------------------------------------------------------- render geral -- */
let lastDiag = 0;
function paint(doc: Document) {
    injectStyles(doc);
    decorateTiles(doc);
    syncPanel(doc);
    if (DEBUG && Date.now() - lastDiag > 4000) {
        lastDiag = Date.now();
        dumpDiagnostics(doc);
    }
}

const observers = new WeakMap<Document, MutationObserver>();
function setupObserver(doc: Document) {
    if (observers.has(doc)) return;
    let t: any = null;
    const obs = new MutationObserver(() => {
        clearTimeout(t);
        t = setTimeout(() => paint(doc), 120);
    });
    obs.observe(doc.body, { childList: true, subtree: true });
    observers.set(doc, obs);
    paint(doc);
}

/* Le as colecoes periodicamente para refletir mudancas feitas pela Steam
 * (multi-selecao nativa) quase em tempo real. */
function startRefreshLoop() {
    if (started) return;
    started = true;
    setInterval(refresh, 2000);
}

/* ------------------------------------------------ painel de configuracoes -- */
const SettingsContent = () => {
    return (
        <div style={{ padding: '8px 0' }}>
            <div style={{ fontSize: '16px', fontWeight: 700, marginBottom: '6px' }}>Game Backlog</div>
            <div style={{ fontSize: '13px', color: '#8f98a0', lineHeight: 1.6 }}>
                Marque um jogo de duas formas: pelo painel na página do jogo, ou — para marcar
                vários de uma vez — selecionando vários jogos (Ctrl/Shift) e usando o
                <b style={{ color: '#c7d5e0' }}> "Adicionar à coleção"</b> nativo da Steam. Os status são:
                <b style={{ color: '#a585e0' }}> PLAN TO PLAY</b>,
                <b style={{ color: '#6ea3e0' }}> PLAYING</b>,
                <b style={{ color: '#1d9e75' }}> COMPLETED</b> e
                <b style={{ color: '#d96b6b' }}> DROPPED</b>.
                Cada um é uma coleção da Steam; a capa recebe a faixa colorida do status.
            </div>
            <button
                style={{
                    marginTop: '16px', padding: '8px 14px', cursor: 'pointer', border: 'none',
                    borderRadius: '4px', background: '#5a2a2a', color: '#f3c0c0', fontSize: '13px', fontWeight: 600,
                }}
                onClick={async (e) => {
                    const b = e.currentTarget as HTMLButtonElement;
                    b.textContent = 'Limpando...';
                    try {
                        await clearAll();
                        refresh();
                        b.textContent = 'Coleções de status esvaziadas.';
                    } catch (err) {
                        b.textContent = 'Falhou, tente de novo.';
                    }
                }}
            >
                Esvaziar as coleções de status
            </button>
        </div>
    );
};

/* ------------------------------------------------------------ entrada ------ */
export default definePlugin(() => {
    log('plugin carregando...');

    Millennium.AddWindowCreateHook?.((context: any) => {
        if (!context.m_strName?.startsWith('SP ')) return;
        const doc: Document | undefined = context.m_popup?.document;
        if (!doc?.body) return;
        if (!activeDocs.includes(doc)) activeDocs.push(doc);
        setupObserver(doc);
        statusMap = readStatusFromCollections();
        lastCanonical = canonical(statusMap);
        paint(doc);
        startRefreshLoop();
    });

    return {
        title: 'Game Backlog',
        icon: <IconsModule.Settings />,
        content: <SettingsContent />,
    };
});
