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

  chrome.storage.sync.get(DEFAULTS, cfg => {
    // Corrige os allowedStatuses se vieram como objetos vazios
    if (cfg.allowedStatuses && cfg.allowedStatuses.some(item => typeof item === 'object' && !(item instanceof RegExp))) {
      cfg.allowedStatuses = DEFAULTS.allowedStatuses;
      log('Fixed invalid allowedStatuses configuration');
    }
    init(cfg);
  });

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
  // Função para buscar accounts disponíveis do JIRA
  async function getAvailableAccounts(cfg) {
    try {
      const jiraUrl = cfg.baseUrl || window.location.origin;
      
      // Tenta diferentes endpoints para buscar accounts/billing categories
      const endpoints = [
        '/rest/api/2/field', // Campos customizados
        '/rest/api/2/myself', // Informações do usuário
        '/rest/tempo-accounts/1/account', // Tempo (se instalado)
        '/rest/api/2/project', // Projetos (pode ter billing info)
      ];
      
      for (const endpoint of endpoints) {
        try {
          const response = await fetch(`${jiraUrl}${endpoint}`, {
            credentials: 'same-origin'
          });
          
          if (response.ok) {
            const data = await response.json();
            log('Account endpoint response:', endpoint, data);
            
            // Procura por campos relacionados a billing/account
            if (Array.isArray(data)) {
              const accountFields = data.filter(field => 
                field.name && (
                  field.name.toLowerCase().includes('account') ||
                  field.name.toLowerCase().includes('billing') ||
                  field.name.toLowerCase().includes('cost') ||
                  field.name.toLowerCase().includes('opex') ||
                  field.name.toLowerCase().includes('capex')
                )
              );
              
              if (accountFields.length > 0) {
                log('Found account fields:', accountFields);
                
                // Se encontrou campos, tenta buscar as opções
                for (const field of accountFields) {
                  if (field.allowedValues && field.allowedValues.length > 0) {
                    return field.allowedValues.map(v => v.name || v.value || v);
                  }
                }
              }
            }
          }
        } catch (err) {
          log('Error with endpoint', endpoint, ':', err);
        }
      }
      
      // Se não encontrou nada, retorna opções padrão
      log('No account options found, using defaults');
      return [
        'Opex - Não Capitalizavel',
        'Capex - Capitalizavel', 
        'Manutenção',
        'Suporte'
      ];
      
    } catch (error) {
      log('Error fetching accounts:', error);
      return [
        'Opex - Não Capitalizavel',
        'Capex - Capitalizavel',
        'Manutenção', 
        'Suporte'
      ];
    }
  }

  // Função para criar diálogo customizado com botões OK, Registrar e Cancelar
  function showCustomDialog(message, issueKey, cfg) {
    return new Promise((resolve) => {
      // Remove diálogos existentes
      const existingDialog = document.getElementById('worklog-custom-dialog');
      if (existingDialog) {
        existingDialog.remove();
      }

      // Cria overlay
      const overlay = document.createElement('div');
      overlay.id = 'worklog-custom-dialog';
      overlay.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background: rgba(0, 0, 0, 0.5);
        z-index: 10000;
        display: flex;
        align-items: center;
        justify-content: center;
        font-family: Arial, sans-serif;
      `;

      // Cria diálogo
      const dialog = document.createElement('div');
      dialog.style.cssText = `
        background: white;
        padding: 20px;
        border-radius: 8px;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
        max-width: 400px;
        min-width: 300px;
        text-align: center;
      `;

      // Conteúdo do diálogo
      dialog.innerHTML = `
        <div style="margin-bottom: 20px; line-height: 1.4; white-space: pre-line;">${message}</div>
        <div style="display: flex; gap: 10px; justify-content: center;">
          <button id="dialog-ok" style="
            background: #0052cc;
            color: white;
            border: none;
            padding: 8px 16px;
            border-radius: 4px;
            cursor: pointer;
            font-size: 14px;
          ">OK</button>
          <button id="dialog-register" style="
            background: #36b37e;
            color: white;
            border: none;
            padding: 8px 16px;
            border-radius: 4px;
            cursor: pointer;
            font-size: 14px;
          ">Registrar</button>
          <button id="dialog-cancel" style="
            background: #6b778c;
            color: white;
            border: none;
            padding: 8px 16px;
            border-radius: 4px;
            cursor: pointer;
            font-size: 14px;
          ">Cancelar</button>
        </div>
      `;

      overlay.appendChild(dialog);
      document.body.appendChild(overlay);

      // Event listeners para os botões
      document.getElementById('dialog-ok').onclick = () => {
        overlay.remove();
        resolve('ok');
      };

      document.getElementById('dialog-register').onclick = () => {
        overlay.remove();
        resolve('register');
      };

      document.getElementById('dialog-cancel').onclick = () => {
        overlay.remove();
        resolve('cancel');
      };

      // Fechar com ESC
      const escHandler = (e) => {
        if (e.key === 'Escape') {
          overlay.remove();
          document.removeEventListener('keydown', escHandler);
          resolve('cancel');
        }
      };
      document.addEventListener('keydown', escHandler);

      // Fechar clicando fora
      overlay.onclick = (e) => {
        if (e.target === overlay) {
          overlay.remove();
          resolve('cancel');
        }
      };
    });
  }

  // Função para buscar todos os apontamentos da demanda e exibir resumo
  async function loadWorklogSummary(issueKey, cfg) {
    try {
      const jiraUrl = cfg.baseUrl || window.location.origin;
      
      // Busca todos os worklogs da issue
      const response = await fetch(`${jiraUrl}/rest/api/2/issue/${issueKey}/worklog`, {
        credentials: 'same-origin'
      });
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      
      const data = await response.json();
      const worklogs = data.worklogs || [];
      
      log('All worklogs for issue:', worklogs);
      
      // Agrupa por data
      const worklogsByDate = {};
      let totalSeconds = 0;
      
      worklogs.forEach(worklog => {
        const date = new Date(worklog.started).toISOString().split('T')[0];
        totalSeconds += worklog.timeSpentSeconds || 0;
        
        if (!worklogsByDate[date]) {
          worklogsByDate[date] = [];
        }
        
        worklogsByDate[date].push({
          id: worklog.id,
          timeSpentSeconds: worklog.timeSpentSeconds,
          timeSpent: worklog.timeSpent,
          comment: worklog.comment,
          author: worklog.author?.displayName || 'Unknown'
        });
      });
      
      // Ordena as datas (mais recente primeiro)
      const sortedDates = Object.keys(worklogsByDate).sort((a, b) => new Date(b) - new Date(a));
      
      // Monta HTML do resumo
      let summaryHtml = `
        <div style="background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 4px; padding: 12px; margin-bottom: 15px;">
          <h4 style="margin: 0 0 10px 0; color: #495057;">📊 Resumo de Apontamentos</h4>
          <div style="margin-bottom: 10px;">
            <strong>Total geral:</strong> ${formatHhMm(totalSeconds)}
          </div>
      `;
      
      if (sortedDates.length === 0) {
        summaryHtml += '<div style="color: #6c757d; font-style: italic;">Nenhum apontamento encontrado para esta demanda.</div>';
      } else {
        summaryHtml += '<div style="max-height: 120px; overflow-y: auto; font-size: 13px;">';
        
        sortedDates.slice(0, 10).forEach(date => { // Mostra últimos 10 dias
          const dayWorklogs = worklogsByDate[date];
          const dayTotal = dayWorklogs.reduce((sum, w) => sum + (w.timeSpentSeconds || 0), 0);
          const formattedDate = new Date(date + 'T12:00:00').toLocaleDateString('pt-BR');
          
          summaryHtml += `
            <div style="margin-bottom: 4px; padding: 4px; background: white; border-radius: 2px;">
              <strong>${formattedDate}:</strong> ${formatHhMm(dayTotal)}
              ${dayWorklogs.length > 1 ? ` (${dayWorklogs.length} registros)` : ''}
            </div>
          `;
        });
        
        if (sortedDates.length > 10) {
          summaryHtml += `<div style="color: #6c757d; font-style: italic;">... e mais ${sortedDates.length - 10} dias</div>`;
        }
        
        summaryHtml += '</div>';
      }
      
      summaryHtml += '</div>';
      
      return {
        summaryHtml,
        worklogsByDate,
        totalSeconds
      };
      
    } catch (error) {
      log('Error loading worklog summary:', error);
      return {
        summaryHtml: '<div style="color: #dc3545;">Erro ao carregar resumo de apontamentos</div>',
        worklogsByDate: {},
        totalSeconds: 0
      };
    }
  }

  // Função para carregar dados de apontamento existente para o dia selecionado
  async function loadExistingWorklogForDate(issueKey, date, worklogsByDate) {
    try {
      const dayWorklogs = worklogsByDate[date] || [];
      
      if (dayWorklogs.length === 0) {
        log('No existing worklog for date:', date);
        return null;
      }
      
      // Se há mais de um worklog no dia, soma todos
      const totalSeconds = dayWorklogs.reduce((sum, w) => sum + (w.timeSpentSeconds || 0), 0);
      const comments = dayWorklogs.map(w => w.comment).filter(c => c && c.trim()).join(' | ');
      
      log('Found existing worklog for date:', date, {
        totalSeconds,
        comments,
        count: dayWorklogs.length
      });
      
      return {
        totalSeconds,
        comments,
        worklogs: dayWorklogs
      };
      
    } catch (error) {
      log('Error loading existing worklog:', error);
      return null;
    }
  }

  // Função para mostrar interface de registro de apontamentos
