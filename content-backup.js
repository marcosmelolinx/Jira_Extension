(function(){
  const DEFAULTS = {
    // Jira Server/DC
    baseUrl: 'https://jira.linx.com.br',
    // API Jira Server/DC v2
    apiTemplate: '{baseUrl}/rest/api/2/issue/{id}/worklog',

    // Issue key a partir da URL (ex.: /browse/MODAJOI-92386)
    demandIdStrategy: 'url',
    demandIdUrlRegex: /\/browse\/([A-Z][A-Z0-9]+-\d+)/i,
    demandIdDomSelector: '[data-issue-key]',

    // Seletores dos elementos de transição
    // 1) Itens do dropdown de transições (como no seu HTML)
    transitionAnchorsSelector:
      'a.issueaction-workflow-transition, ' +
      'a[href*="WorkflowUIDispatcher.jspa"][id^="action_id_"], ' + // botões diretos na toolbar
      'a[href*="WorkflowUIDispatcher.jspa"].aui-list-item-link, ' +
      'a[id^="action_id_"], ' + // IDs de ação
      'button[data-transition-id], ' + // botões com data-transition-id
      '[role="menuitem"][href*="WorkflowUIDispatcher"], ' + // itens de menu
      '.transition-item a, ' + // links em itens de transição
      '.workflow-transition a', // links de workflow

    // 2) Trigger que abre o dropdown e o próprio dropdown
    menuTriggerSelector: '#opsbar-transitions_more',
    dropdownSelector: '#opsbar-transitions_more_drop',

    // Status que NÃO disparam alerta
    allowedStatuses: [
      /^\s*backlog\s*$/i,
      /^\s*to\s*dev\s*$/i,
      /^\s*in\s*dev\s*$/i,
      /^\s*analysis\s*$/i,
      /an[áa]lise/i
    ],

    // Paginação para somar worklogs
    worklogPageSize: 1000,
    
    // Debug mode
    debug: false
  };

  chrome.storage.sync.get(DEFAULTS, cfg => init(cfg));

  function log(...args) {
    const cfg = window.__apontConfig;
    if (cfg?.debug) {
      console.log('[Bloqueio Apontamento]', ...args);
    }
  }

  function init(cfg){
    window.__apontConfig = cfg; // Disponibiliza config globalmente para debug
    log('Inicializando extensão com config:', cfg);
    
    const obs = new MutationObserver(() => {
      log('DOM changed, reattaching...');
      attachAll(cfg);
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    attachAll(cfg);

    // Quando abrir o menu, espere render e conecte novamente
    const trigger = document.querySelector(cfg.menuTriggerSelector);
    if (trigger && !trigger.__apontHookedOpen){
      log('Hooking menu trigger:', trigger);
      trigger.__apontHookedOpen = true;
      ['click','keydown'].forEach(ev =>
        trigger.addEventListener(ev, () => {
          log('Menu trigger activated, reattaching in 100ms...');
          setTimeout(() => attachAll(cfg), 100);
        }, true)
      );
    }
  }

  // Conecta handlers a todos os links de transição (toolbar + dropdown)
  function attachAll(cfg){
    document.querySelectorAll(cfg.transitionAnchorsSelector).forEach(a => {
      if (a.__apontHooked) return;
      a.__apontHooked = true;

      ['click','keydown','mousedown'].forEach(evt => {
        a.addEventListener(evt, async (e) => {
          if (e.type === 'keydown' && !['Enter',' '].includes(e.key)) return;

          try{
            // Descobre o status alvo (ex.: "Analysis", "Done", etc.)
            const target = extractTargetStatusFromLink(a);
            if (isAllowed(target, cfg)) return; // permitido → sem alerta

            const issueKey = extractIssueKey(cfg);
            if (!issueKey) return;

            const totalSeconds = await getTotalWorklogSeconds(issueKey, cfg);
            const formatted = formatHhMm(totalSeconds);

            const msg =
              `Alterar status para “${titleCase((target||'').trim() || '---')}".\n` +
              `Tempo apontado até agora: ${formatted}.\n\n` +
              `Deseja continuar?`;

            const ok = window.confirm(msg);
            if (!ok){
              e.preventDefault();
              e.stopImmediatePropagation();
            }
          }catch(err){
            console.error('[Transition Alert]', err);
            // Em erro, não bloqueia.
          }
        }, true); // captura cedo
      });
    });
  }

  // ---------- Ler status alvo a partir do link ----------
  function extractTargetStatusFromLink(a){
    // 1) lozenge de destino (direita)
    const lozenge = a.querySelector('.transition-label .workflow-cell:last-child .jira-issue-status-lozenge');
    if (lozenge?.textContent) return lozenge.textContent.trim();

    // 2) último span na célula de destino
    const lastCell = a.querySelector('.transition-label .workflow-cell:last-child span');
    if (lastCell?.textContent) return lastCell.textContent.trim();

    // 3) qualquer lozenge
    const anyLozenge = a.querySelector('.jira-issue-status-lozenge');
    if (anyLozenge?.textContent) return anyLozenge.textContent.trim();

    // 4) fallback: texto do link
    return (a.getAttribute('aria-label') || a.innerText || a.textContent || '')
      .replace(/\s+/g,' ').trim();
  }

  // ---------- Regras ----------
  function isAllowed(status, cfg){
    const s = (status || '').trim();
    return cfg.allowedStatuses.some(rx => rx.test(s));
  }

  // ---------- Worklogs (soma paginada) ----------
  async function getTotalWorklogSeconds(issueKey, cfg){
    const baseUrl = (cfg.baseUrl && cfg.baseUrl.trim()) || location.origin;
    const base = cfg.apiTemplate
      .replace('{baseUrl}', baseUrl.replace(/\/+$/,''))
      .replace('{id}', encodeURIComponent(issueKey));

    const pageSize = clamp(Number(cfg.worklogPageSize)||1000, 20, 1000);
    let startAt = 0, total = 0, sum = 0;

    do{
      const url = `${base}?startAt=${startAt}&maxResults=${pageSize}`;
      const resp = await fetch(url, { credentials: 'include' });
      if(!resp.ok) throw new Error('HTTP '+resp.status);
      const data = await resp.json();

      total = Number(data.total) || 0;
      const wls = Array.isArray(data.worklogs) ? data.worklogs : [];
      for (const wl of wls) sum += Number(wl.timeSpentSeconds) || 0;

      startAt += wls.length;
    } while (startAt < total);

    return sum;
  }

  // ---------- Utilidades ----------
  function extractIssueKey(cfg){
    if (cfg.demandIdStrategy === 'dom'){
      const el = document.querySelector(cfg.demandIdDomSelector);
      return el?.getAttribute('data-issue-key') || el?.value || null;
    }
    let rx = cfg.demandIdUrlRegex;
    if (typeof rx === 'string'){
      const m = rx.match(/^\/(.*)\/([gimsuy]*)$/);
      rx = m ? new RegExp(m[1], m[2]) : new RegExp(rx, 'i');
    }
    const m2 = window.location.pathname.match(rx);
    if (m2) return m2[1];
    const sp = new URLSearchParams(location.search);
    return sp.get('selectedIssue');
  }

  function formatHhMm(seconds){
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return `${h}h ${String(m).padStart(2,'0')}m`;
  }

  const titleCase = s => s.replace(/\w\S*/g, t => t[0].toUpperCase() + t.slice(1));
  const clamp = (v,min,max) => Math.max(min, Math.min(max, v));
})();
