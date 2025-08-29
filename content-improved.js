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

    // Seletores dos elementos de transição - expandidos
    transitionAnchorsSelector:
      'a.issueaction-workflow-transition, ' +
      'a[href*="WorkflowUIDispatcher.jspa"][id^="action_id_"], ' + // botões diretos na toolbar
      'a[href*="WorkflowUIDispatcher.jspa"].aui-list-item-link, ' +
      'a[id^="action_id_"], ' + // IDs de ação
      'button[data-transition-id], ' + // botões com data-transition-id
      '[role="menuitem"][href*="WorkflowUIDispatcher"], ' + // itens de menu
      '.transition-item a, ' + // links em itens de transição
      '.workflow-transition a, ' + // links de workflow
      '.opsbar-nav a[href*="WorkflowUIDispatcher"], ' + // barra de operações
      '.workflow-ui-button', // botões de workflow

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
    debug: true // Habilitado por padrão para identificar problemas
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
    
    // Aguarda um pouco antes de começar para garantir que a página foi carregada
    setTimeout(() => {
      const obs = new MutationObserver(debounce(() => {
        log('DOM changed, reattaching...');
        attachAll(cfg);
      }, 200));
      obs.observe(document.documentElement, { childList: true, subtree: true });
      attachAll(cfg);

      // Quando abrir o menu, espere render e conecte novamente
      setupMenuTrigger(cfg);
    }, 1000);
  }

  function setupMenuTrigger(cfg) {
    const trigger = document.querySelector(cfg.menuTriggerSelector);
    if (trigger && !trigger.__apontHookedOpen){
      log('Hooking menu trigger:', trigger);
      trigger.__apontHookedOpen = true;
      ['click','keydown'].forEach(ev =>
        trigger.addEventListener(ev, () => {
          log('Menu trigger activated, reattaching in 200ms...');
          setTimeout(() => attachAll(cfg), 200);
        }, true)
      );
    }
  }

  // Debounce function para evitar muitas execuções
  function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
      const later = () => {
        clearTimeout(timeout);
        func(...args);
      };
      clearTimeout(timeout);
      timeout = setTimeout(later, wait);
    };
  }

  // Conecta handlers a todos os links de transição (toolbar + dropdown)
  function attachAll(cfg){
    const anchors = document.querySelectorAll(cfg.transitionAnchorsSelector);
    log(`Found ${anchors.length} transition anchors with selector: ${cfg.transitionAnchorsSelector}`);
    
    anchors.forEach((a, index) => {
      if (a.__apontHooked) return;
      a.__apontHooked = true;

      log(`Hooking anchor ${index + 1}:`, {
        text: a.textContent?.trim(),
        href: a.href,
        id: a.id,
        className: a.className,
        element: a
      });

      ['click','keydown','mousedown'].forEach(evt => {
        a.addEventListener(evt, async (e) => {
          if (e.type === 'keydown' && !['Enter',' '].includes(e.key)) return;

          log(`Event ${e.type} triggered on anchor:`, {
            text: a.textContent?.trim(),
            href: a.href,
            target: e.target
          });

          try{
            // Descobre o status alvo (ex.: "Analysis", "Done", etc.)
            const target = extractTargetStatusFromLink(a);
            log('Extracted target status:', target);
            
            if (isAllowed(target, cfg)) {
              log('Status is allowed, proceeding without alert');
              return; // permitido → sem alerta
            }

            const issueKey = extractIssueKey(cfg);
            log('Extracted issue key:', issueKey);
            
            if (!issueKey) {
              log('No issue key found, skipping');
              return;
            }

            log('Fetching worklogs for issue:', issueKey);
            const totalSeconds = await getTotalWorklogSeconds(issueKey, cfg);
            const formatted = formatHhMm(totalSeconds);
            log('Total worklog time:', formatted, `(${totalSeconds} seconds)`);

            const msg =
              `Alterar status para "${titleCase((target||'').trim() || '---')}".\n` +
              `Tempo apontado até agora: ${formatted}.\n\n` +
              `Deseja continuar?`;

            log('Showing confirmation dialog with message:', msg);
            const ok = window.confirm(msg);
            log('User response:', ok ? 'OK' : 'Cancel');
            
            if (!ok){
              log('Preventing default action');
              e.preventDefault();
              e.stopImmediatePropagation();
              e.stopPropagation();
              return false;
            }
          }catch(err){
            console.error('[Transition Alert]', err);
            log('Error occurred:', err);
            // Em erro, não bloqueia.
          }
        }, true); // captura cedo
      });
    });
  }

  // ---------- Ler status alvo a partir do link ----------
  function extractTargetStatusFromLink(a){
    log('Extracting target status from link:', a);
    
    // 1) lozenge de destino (direita)
    const lozenge = a.querySelector('.transition-label .workflow-cell:last-child .jira-issue-status-lozenge');
    if (lozenge?.textContent) {
      log('Found lozenge:', lozenge.textContent.trim());
      return lozenge.textContent.trim();
    }

    // 2) último span na célula de destino
    const lastCell = a.querySelector('.transition-label .workflow-cell:last-child span');
    if (lastCell?.textContent) {
      log('Found lastCell span:', lastCell.textContent.trim());
      return lastCell.textContent.trim();
    }

    // 3) qualquer lozenge
    const anyLozenge = a.querySelector('.jira-issue-status-lozenge');
    if (anyLozenge?.textContent) {
      log('Found any lozenge:', anyLozenge.textContent.trim());
      return anyLozenge.textContent.trim();
    }

    // 4) título ou aria-label
    const ariaLabel = a.getAttribute('aria-label');
    if (ariaLabel) {
      log('Found aria-label:', ariaLabel);
      return ariaLabel.replace(/\s+/g,' ').trim();
    }

    // 5) fallback: texto do link
    const linkText = (a.innerText || a.textContent || '').replace(/\s+/g,' ').trim();
    log('Using fallback text:', linkText);
    return linkText;
  }

  // ---------- Regras ----------
  function isAllowed(status, cfg){
    const s = (status || '').trim();
    const allowed = cfg.allowedStatuses.some(rx => rx.test(s));
    log(`Status "${s}" is ${allowed ? 'allowed' : 'blocked'}`);
    return allowed;
  }

  // ---------- Worklogs (soma paginada) ----------
  async function getTotalWorklogSeconds(issueKey, cfg){
    try {
      const baseUrl = (cfg.baseUrl && cfg.baseUrl.trim()) || location.origin;
      const base = cfg.apiTemplate
        .replace('{baseUrl}', baseUrl.replace(/\/+$/,''))
        .replace('{id}', encodeURIComponent(issueKey));

      const pageSize = clamp(Number(cfg.worklogPageSize)||1000, 20, 1000);
      let startAt = 0, total = 0, sum = 0;

      do{
        const url = `${base}?startAt=${startAt}&maxResults=${pageSize}`;
        log('Fetching worklogs from:', url);
        
        const resp = await fetch(url, { credentials: 'include' });
        if(!resp.ok) throw new Error('HTTP '+resp.status);
        const data = await resp.json();

        total = Number(data.total) || 0;
        const wls = Array.isArray(data.worklogs) ? data.worklogs : [];
        
        log(`Received ${wls.length} worklogs (total: ${total})`);
        
        for (const wl of wls) sum += Number(wl.timeSpentSeconds) || 0;

        startAt += wls.length;
      } while (startAt < total);

      log(`Total worklog seconds: ${sum}`);
      return sum;
    } catch (error) {
      log('Error fetching worklogs:', error);
      throw error;
    }
  }

  // ---------- Utilidades ----------
  function extractIssueKey(cfg){
    try {
      if (cfg.demandIdStrategy === 'dom'){
        const el = document.querySelector(cfg.demandIdDomSelector);
        const key = el?.getAttribute('data-issue-key') || el?.value || null;
        log('Extracted issue key from DOM:', key);
        return key;
      }
      
      let rx = cfg.demandIdUrlRegex;
      if (typeof rx === 'string'){
        const m = rx.match(/^\/(.*)\/([gimsuy]*)$/);
        rx = m ? new RegExp(m[1], m[2]) : new RegExp(rx, 'i');
      }
      
      const m2 = window.location.pathname.match(rx);
      if (m2) {
        log('Extracted issue key from URL path:', m2[1]);
        return m2[1];
      }
      
      const sp = new URLSearchParams(location.search);
      const selectedIssue = sp.get('selectedIssue');
      if (selectedIssue) {
        log('Extracted issue key from query param:', selectedIssue);
        return selectedIssue;
      }
      
      log('No issue key found');
      return null;
    } catch (error) {
      log('Error extracting issue key:', error);
      return null;
    }
  }

  function formatHhMm(seconds){
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return `${h}h ${String(m).padStart(2,'0')}m`;
  }

  const titleCase = s => s.replace(/\w\S*/g, t => t[0].toUpperCase() + t.slice(1));
  const clamp = (v,min,max) => Math.max(min, Math.min(max, v));
  
  // Expõe algumas funções para debug no console
  window.__bloqueioApontamento = {
    config: () => window.__apontConfig,
    reattach: () => attachAll(window.__apontConfig),
    testSelector: (selector) => document.querySelectorAll(selector),
    testExtraction: (element) => extractTargetStatusFromLink(element),
    log: log
  };
})();
