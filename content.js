(function(){
  const DEFAULTS = {
    baseUrl: 'https://jira.linx.com.br',
    apiTemplate: '{baseUrl}/rest/api/2/issue/{id}/worklog',
    demandIdStrategy: 'url',
    demandIdUrlRegex: /\/browse\/([A-Z][A-Z0-9]+-\d+)/i,
    // Removendo blockedStatuses - agora intercepta TODAS as transições
    requireWorklogForTransitions: true, // Nova opção para exigir worklog em qualquer transição
    openStatuses: ['Aberto', 'Em Progresso', 'In Progress', 'Reaberto'],
    tempoWorklogApi: '{baseUrl}/rest/tempo-timesheets/4/worklogs',
    currentUser: 'user'
  };

  let config = null;

  // Função para log debug
  function log(...args) {
    console.log('[Bloqueio Apontamento]', ...args);
  }

    // Função para detectar se um elemento representa uma transição de status
  async function isStatusTransitionElement(element) {
    if (!element) return false;
    
    const href = element.href || '';
    const text = element.textContent?.trim().toLowerCase() || '';
    const title = element.title?.toLowerCase() || '';
    const className = element.className || '';
    
    // Verifica se é uma ação do JIRA (transições usam action= no URL)
    if (href.includes('action=')) {
      log('Status transition detected by action URL:', href);
      
      // Extrai o status de destino para verificar se deve ser ignorado
      const targetStatus = extractTargetStatusFromLink(element);
      if (shouldIgnoreStatus(targetStatus)) {
        log('Ignoring transition to status:', targetStatus);
        return false;
      }
      
      // Verifica se há apontamentos na issue
      const issueKey = extractIssueKeyFromUrl();
      if (issueKey) {
        const worklogs = await getExistingWorklogs(issueKey);
        if (worklogs.length === 0) {
          log('No worklogs found - showing dialog automatically');
          return true;
        }
      }
      
      return true;
    }
    
    // Verifica se contém texto indicativo de transições de status (excluindo os ignorados)
    const transitionKeywords = [
      'concluir', 'concluída', 'concluido', 'done', 'resolved',
      'in test', 'testing', 'em teste',
      'to test', 'para teste',
      'code review', 'revisão', 'review',
      'in progress', 'em progresso', 'em andamento',
      'reopen', 'reabrir',
      'close', 'fechar'
    ];
    
    const hasTransitionKeyword = transitionKeywords.some(keyword => 
      text.includes(keyword) || title.includes(keyword)
    );
    
    if (hasTransitionKeyword) {
      log('Status transition detected by keyword:', text, title);
      return true;
    }
    
    // Verifica se está em seções específicas de workflow
    if (className.includes('workflow') || className.includes('transition')) {
      log('Status transition detected by class:', className);
      return true;
    }
    
    return false;
  }

  // Função para verificar se um status deve ser ignorado
  function shouldIgnoreStatus(status) {
    if (!status) return false;
    
    const ignoredStatuses = [
      'analys', 'analysis', 'análise',
      'backlog', 
      'in dev', 'in development', 'em desenvolvimento',
      'to dev', 'to development', 'para desenvolvimento'
    ];
    
    const statusLower = status.toLowerCase();
    return ignoredStatuses.some(ignored => statusLower.includes(ignored));
  }

  // Função para inserir lista de apontamentos no HTML da página
  async function insertWorklogsIntoPage() {
    console.log('[Bloqueio Apontamento] === INICIANDO insertWorklogsIntoPage ===');
    
    try {
      const issueKey = extractIssueKeyFromUrl();
      console.log('[Bloqueio Apontamento] Issue key extraída:', issueKey);
      
      if (!issueKey) {
        console.log('[Bloqueio Apontamento] No issue key found, skipping worklog insertion');
        return;
      }

      console.log('[Bloqueio Apontamento] Buscando elementos DOM para inserção...');
      
      // Busca o local específico para inserir
      let insertionPoint = null;
      
      // Estratégia 1: Insere na sidebar após o módulo de pessoas
      const peopleModContent = document.querySelector('#peoplemodule .mod-content');
      const viewIssueSidebar = document.querySelector('#viewissuesidebar');
      
      console.log('[Bloqueio Apontamento] peopleModContent encontrado:', !!peopleModContent);
      console.log('[Bloqueio Apontamento] viewIssueSidebar encontrado:', !!viewIssueSidebar);
      
      if (peopleModContent) {
        insertionPoint = peopleModContent;
        console.log('[Bloqueio Apontamento] Using peoplemodule mod-content as insertion point');
      } else if (viewIssueSidebar) {
        insertionPoint = viewIssueSidebar;
        console.log('[Bloqueio Apontamento] Using viewissuesidebar as fallback insertion point');
      } else {
        // Estratégia 2: Fallback para o details-module principal
        const detailsModContent = document.querySelector('#details-module .mod-content');
        console.log('[Bloqueio Apontamento] detailsModContent encontrado (fallback):', !!detailsModContent);
        
        if (detailsModContent) {
          insertionPoint = detailsModContent;
          console.log('[Bloqueio Apontamento] Using details-module mod-content as fallback');
        }
      }
      
      // Estratégia 2: Busca pela lista de propriedades principal
      if (!insertionPoint) {
        const issueDetailsUl = document.querySelector('#issuedetails');
        console.log('[Bloqueio Apontamento] issueDetailsUl encontrado:', !!issueDetailsUl);
        if (issueDetailsUl) {
          insertionPoint = issueDetailsUl.parentNode; // mod-content
          console.log('[Bloqueio Apontamento] Found insertion point via issuedetails');
        }
      }
      
      if (!insertionPoint) {
        console.log('[Bloqueio Apontamento] Insertion point not found, trying fallback strategies');
        // Fallback: tenta encontrar qualquer container de conteúdo
        const fallbackCandidates = [
          document.querySelector('.issue-main-column'),
          document.querySelector('.issue-body-content'), 
          document.querySelector('#issue-content'),
          document.querySelector('.aui-page-panel-content')
        ];
        
        console.log('[Bloqueio Apontamento] Testando candidatos de fallback...');
        
        for (let i = 0; i < fallbackCandidates.length; i++) {
          const candidate = fallbackCandidates[i];
          console.log(`[Bloqueio Apontamento] Candidato ${i + 1} encontrado:`, !!candidate);
          if (candidate) {
            insertionPoint = candidate;
            console.log('[Bloqueio Apontamento] Using fallback insertion point:', candidate.className || candidate.id);
            break;
          }
        }
      }

      console.log('[Bloqueio Apontamento] Ponto de inserção final:', !!insertionPoint);

      // Verifica se já existe uma seção de worklogs
      const existingWorklogsSection = document.getElementById('worklog-section-inserted');
      if (existingWorklogsSection) {
        console.log('[Bloqueio Apontamento] Removendo seção de worklog existente');
        existingWorklogsSection.remove();
      }

      // Busca os apontamentos existentes
      console.log('[Bloqueio Apontamento] Inserting worklogs into page for issue:', issueKey);
      const worklogs = await getExistingWorklogs(issueKey);
      console.log('[Bloqueio Apontamento] Worklogs encontrados:', worklogs?.length || 0);

      // Cria o elemento container para os apontamentos 
      const worklogSection = document.createElement('div');
      worklogSection.id = 'worklog-section-inserted';
      worklogSection.style.cssText = 'margin: 20px 0; padding: 15px; border-top: 1px solid #ddd; background: #f8f9fa; border-radius: 4px;';      let worklogSectionHTML = '';
      
      if (worklogs.length > 0) {
        // Calcula tempo total
        const totalTimeSpent = worklogs.reduce((total, worklog) => {
          const timeMatch = worklog.timeSpent.match(/(\d+)h\s*(\d+)m|(\d+)h|(\d+)m/);
          if (timeMatch) {
            const hours = parseInt(timeMatch[1] || timeMatch[3] || 0);
            const minutes = parseInt(timeMatch[2] || timeMatch[4] || 0);
            return total + (hours * 60) + minutes;
          }
          return total;
        }, 0);
        
        const totalHours = Math.floor(totalTimeSpent / 60);
        const totalMinutes = totalTimeSpent % 60;
        const totalTimeFormatted = totalHours > 0 ? `${totalHours}h ${totalMinutes}m` : `${totalMinutes}m`;

        worklogSectionHTML = `
          <div style="margin-bottom: 15px; padding: 8px; background: #0052cc; color: white; border-radius: 4px;">
            <h4 style="margin: 0; font-size: 14px; display: flex; align-items: center; justify-content: space-between;">
              <span style="display: flex; align-items: center;">
                <span style="margin-right: 6px;">📋</span>
                Apontamentos
              </span>
              <div style="background: rgba(255,255,255,0.9); color: #0052cc; padding: 4px 12px; border-radius: 12px; font-size: 12px; font-weight: bold; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">
                Total: ${totalTimeFormatted}
              </div>
            </h4>
          </div>
          <div>
            <div style="max-height: 300px; overflow-y: auto;">`;

        worklogs.forEach((worklog, index) => {
          const typeColor = worklog.type === 'Testes' ? '#36b37e' : 
                           worklog.type === 'Code Review' ? '#ff5630' :
                           worklog.type === 'Reunião' ? '#ff5630' :
                           worklog.type === 'Análise' ? '#6554c0' : '#0052cc';
          
          worklogSectionHTML += `
            <div style="margin-bottom: 8px; padding: 10px; background: white; border-radius: 4px; border-left: 3px solid ${typeColor}; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
              <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 6px;">
                <strong style="color: #172b4d; font-size: 12px;">${worklog.author}</strong>
                <div style="text-align: right; background: #0052cc; color: white; padding: 3px 8px; border-radius: 8px; font-size: 11px; font-weight: bold; box-shadow: 0 1px 2px rgba(0,0,0,0.1);">
                  ⏱️ ${worklog.timeSpent}
                </div>
              </div>
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                <div style="display: flex; gap: 4px; flex-wrap: wrap;">
                  <span style="background: ${typeColor}; color: white; padding: 2px 6px; border-radius: 8px; font-size: 10px; font-weight: bold;">${worklog.type}</span>
                  ${worklog.account !== 'N/A' ? `<span style="background: #6554c0; color: white; padding: 2px 6px; border-radius: 8px; font-size: 10px; font-weight: bold;">${worklog.account}</span>` : ''}
                  ${worklog.estimatedTime ? `<span style="background: #ff8b00; color: white; padding: 2px 6px; border-radius: 8px; font-size: 10px; font-weight: bold;">Est: ${worklog.estimatedTime}</span>` : ''}
                </div>
                <div style="text-align: right; background: #f4f5f7; color: #172b4d; padding: 2px 6px; border-radius: 6px; font-size: 10px; font-weight: bold; border: 1px solid #ddd;">
                  📅 ${worklog.created}
                </div>
              </div>
              <div style="font-size: 11px; color: #172b4d; line-height: 1.4; background: #fafbfc; padding: 6px; border-radius: 3px;">${worklog.description}</div>
            </div>`;
        });

        worklogSectionHTML += `
            </div>
          </div>`;
      } else {
        worklogSectionHTML = `
          <div style="margin-bottom: 15px; padding: 10px; background: #0052cc; color: white; border-radius: 4px; display: flex; justify-content: space-between; align-items: center;">
            <h4 style="margin: 0; font-size: 16px; display: flex; align-items: center;">
              <span style="margin-right: 8px;">📋</span>
              Apontamentos de Tempo
            </h4>
          </div>
          <div>
            <div style="border: 2px dashed #ffab00; border-radius: 6px; padding: 20px; background: #fffbf0; text-align: center;">
              <div style="display: flex; align-items: center; justify-content: center; color: #ff8b00; margin-bottom: 10px;">
                <span style="font-size: 24px; margin-right: 10px;">⚠️</span>
                <strong style="font-size: 16px;">Nenhum apontamento encontrado nesta issue</strong>
              </div>
              <div style="font-size: 14px; color: #5e6c84;">
                Registre seu tempo ao fazer transições de status para manter o controle de horas trabalhadas.
              </div>
            </div>
          </div>`;
      }

      worklogSection.innerHTML = worklogSectionHTML;

      console.log('[Bloqueio Apontamento] Seção de worklog criada, tentando inserir no DOM...');

      // Insere no local identificado
      if (insertionPoint) {
        console.log('[Bloqueio Apontamento] Inserindo no ponto de inserção identificado...');
        
        // Se o ponto de inserção é o mod-content do peoplemodule, adiciona como filho
        if (insertionPoint.closest('#peoplemodule')) {
          insertionPoint.appendChild(worklogSection);
          console.log('[Bloqueio Apontamento] Inserido dentro do mod-content do peoplemodule');
        } else if (insertionPoint.id === 'viewissuesidebar') {
          // Se é a sidebar inteira, adiciona como um novo módulo
          insertionPoint.appendChild(worklogSection);
          console.log('[Bloqueio Apontamento] Inserido como novo módulo na sidebar');
        } else if (insertionPoint.classList && insertionPoint.classList.contains('mod-content')) {
          insertionPoint.appendChild(worklogSection);
          console.log('[Bloqueio Apontamento] Inserido dentro do mod-content');
        } else if (insertionPoint.tagName === 'DIV' && insertionPoint.className.includes('module')) {
          // Se o ponto de inserção é um módulo, insere antes dele
          insertionPoint.parentNode.insertBefore(worklogSection, insertionPoint);
          console.log('[Bloqueio Apontamento] Inserido antes do módulo');
        } else {
          // Caso contrário, insere como filho
          insertionPoint.appendChild(worklogSection);
          console.log('[Bloqueio Apontamento] Inserido como filho do elemento');
        }
        console.log('[Bloqueio Apontamento] Worklogs section inserted successfully at identified location');
      } else {
        // Fallback final: insere no body
        console.log('[Bloqueio Apontamento] FALLBACK: Inserindo no body');
        document.body.appendChild(worklogSection);
        console.log('[Bloqueio Apontamento] Worklogs section inserted as fallback in body');
      }

      // Verifica se foi realmente inserido
      const insertedSection = document.getElementById('worklog-section-inserted');
      console.log('[Bloqueio Apontamento] Seção inserida e visível no DOM:', !!insertedSection);
      if (insertedSection) {
        console.log('[Bloqueio Apontamento] Position no DOM:', insertedSection.getBoundingClientRect());
      }

      // Adiciona funcionalidade de toggle ao cabeçalho
      const toggleButton = worklogSection.querySelector('.toggle-title');
      const modContent = worklogSection.querySelector('.mod-content');
      if (toggleButton && modContent) {
        toggleButton.addEventListener('click', function() {
          const isExpanded = modContent.style.display !== 'none';
          modContent.style.display = isExpanded ? 'none' : 'block';
          toggleButton.setAttribute('aria-expanded', !isExpanded);
        });
      }

    } catch (error) {
      console.log('[Bloqueio Apontamento] ERRO ao inserir worklogs na página:', error);
      console.error('[Bloqueio Apontamento] Stack trace:', error.stack);
    }
    
    console.log('[Bloqueio Apontamento] === FIM insertWorklogsIntoPage ===');
  }

  // Função para buscar apontamentos existentes da issue
  async function getExistingWorklogs(issueKey) {
    try {
      log('Buscando apontamentos existentes para:', issueKey);
      
      // Chamada real à API do JIRA para buscar worklogs
      const response = await fetch(`/rest/api/2/issue/${issueKey}/worklog`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        credentials: 'same-origin' // Usa cookies de autenticação do JIRA
      });
      
      if (!response.ok) {
        log('Erro ao buscar worklogs:', response.status, response.statusText);
        return [];
      }
      
      const data = await response.json();
      log('Dados de worklogs recebidos:', data);
      
      // Processa os worklogs para o formato necessário
      const processedWorklogs = data.worklogs.map(worklog => {
        const author = worklog.author?.displayName || worklog.author?.name || 'Usuário desconhecido';
        const timeSpent = worklog.timeSpent || '0m';
        const description = worklog.comment || 'Sem descrição';
        const created = new Date(worklog.created).toLocaleDateString('pt-BR');
        
        // Extrai metadados da descrição estruturada
        let account = 'N/A';
        let workType = 'Desenvolvimento'; // padrão
        let estimatedTime = null;
        let cleanDescription = description;
        
        // Extrai tipo do trabalho do prefixo [Tipo]
        const typeMatch = description.match(/^\[([^\]]+)\]/);
        if (typeMatch) {
          workType = typeMatch[1];
          cleanDescription = description.replace(/^\[([^\]]+)\]\s*/, '');
        }
        
        // Extrai metadados da seção "--- Detalhes ---"
        const detailsMatch = description.match(/--- Detalhes ---\n(.*?)(?:\n\n|$)/s);
        if (detailsMatch) {
          const detailsSection = detailsMatch[1];
          
          // Extrai account
          const accountMatch = detailsSection.match(/Account:\s*([^\n]+)/);
          if (accountMatch) {
            account = accountMatch[1].trim();
          }
          
          // Extrai tempo estimado
          const estimatedMatch = detailsSection.match(/Estimado:\s*([^\n]+)/);
          if (estimatedMatch) {
            estimatedTime = estimatedMatch[1].trim();
          }
          
          // Remove a seção de detalhes da descrição limpa
          cleanDescription = cleanDescription.replace(/\n\n--- Detalhes ---[\s\S]*$/, '').trim();
        }
        
        // Fallback: tenta identificar o tipo baseado na descrição se não tiver prefixo
        if (workType === 'Desenvolvimento' && !typeMatch) {
          const descLower = description.toLowerCase();
          if (descLower.includes('test') || descLower.includes('teste')) {
            workType = 'Testes';
          } else if (descLower.includes('review') || descLower.includes('revisão')) {
            workType = 'Code Review';
          } else if (descLower.includes('reunião') || descLower.includes('meeting') || descLower.includes('reuniao')) {
            workType = 'Reunião';
          } else if (descLower.includes('análise') || descLower.includes('analise') || descLower.includes('analysis')) {
            workType = 'Análise';
          }
        }
        
        return {
          id: worklog.id,
          author: author,
          timeSpent: timeSpent,
          description: cleanDescription || 'Sem descrição',
          created: created,
          type: workType,
          account: account,
          estimatedTime: estimatedTime,
          originalWorklog: worklog // mantém dados originais para referência
        };
      });
      
      log('Worklogs processados:', processedWorklogs);
      return processedWorklogs;
      
    } catch (error) {
      log('Erro ao buscar apontamentos:', error);
      
      // Fallback para dados mockados em caso de erro
      log('Usando dados mockados como fallback');
      return [
        {
          id: 'mock1',
          author: 'Mock User',
          timeSpent: '1h',
          description: 'Dados de exemplo (erro na API)',
          created: new Date().toLocaleDateString('pt-BR'),
          type: 'Desenvolvimento'
        }
      ];
    }
  }

  // Função para obter informações do usuário atual
  async function getCurrentUser() {
    try {
      const response = await fetch('/rest/api/2/myself', {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        credentials: 'same-origin'
      });
      
      if (response.ok) {
        const user = await response.json();
        log('Usuário atual:', user);
        return user;
      } else {
        log('Erro ao obter usuário atual:', response.status);
        return null;
      }
    } catch (error) {
      log('Erro ao obter usuário atual:', error);
      return null;
    }
  }

  // Função para registrar novo apontamento via API do JIRA
  async function createWorklog(issueKey, worklogData) {
    try {
      log('Criando novo apontamento para:', issueKey, worklogData);
      
      // Prepara descrição estruturada com metadados
      let structuredComment = `[${worklogData.workType}] ${worklogData.description || ''}`;
      
      // Adiciona metadados na descrição
      const metadata = [];
      if (worklogData.account) {
        metadata.push(`Account: ${worklogData.account}`);
      }
      if (worklogData.estimatedSeconds && worklogData.estimatedSeconds > 0) {
        const estHours = Math.floor(worklogData.estimatedSeconds / 3600);
        const estMinutes = Math.floor((worklogData.estimatedSeconds % 3600) / 60);
        const estimatedTime = estHours > 0 ? `${estHours}h ${estMinutes}m` : `${estMinutes}m`;
        metadata.push(`Estimado: ${estimatedTime}`);
      }
      
      if (metadata.length > 0) {
        structuredComment += `\n\n--- Detalhes ---\n${metadata.join('\n')}`;
      }
      
      // Prepara os dados para a API do JIRA conforme documentação oficial
      const jiraWorklogData = {
        comment: structuredComment,
        timeSpentSeconds: worklogData.timeSpentSeconds,
        started: worklogData.started || new Date().toISOString().replace('Z', '+0000')
      };
      
      log('Dados para API JIRA (estrutura oficial):', jiraWorklogData);
      
      // Chamada real à API do JIRA para criar worklog
      const response = await fetch(`/rest/api/2/issue/${issueKey}/worklog`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'X-Atlassian-Token': 'no-check' // Protege contra CSRF
        },
        credentials: 'same-origin',
        body: JSON.stringify(jiraWorklogData)
      });
      
      if (!response.ok) {
        const errorText = await response.text();
        log('Erro ao criar worklog:', response.status, response.statusText, errorText);
        throw new Error(`Erro ${response.status}: ${response.statusText}`);
      }
      
      const result = await response.json();
      log('Worklog criado com sucesso:', result);
      
      return {
        success: true,
        worklog: result
      };
      
    } catch (error) {
      log('Erro ao criar apontamento:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  // Função para verificar se deve bloquear a transição
  async function shouldBlockTransition(targetStatus, cfg, element) {
    if (!cfg?.requireWorklogForTransitions) return false;
    
    // Verifica se o status deve ser ignorado
    if (shouldIgnoreStatus(targetStatus)) {
      log('Status ignored:', targetStatus);
      return false;
    }
    
    // Usa detecção baseada no elemento se disponível
    if (element) {
      const isTransition = await isStatusTransitionElement(element);
      if (isTransition) {
        log('Transition detected by element analysis - requiring worklog');
        return true;
      }
    }
    
    // Fallback: verifica se tem status válido
    const hasValidStatus = targetStatus && targetStatus.trim().length > 0;
    
    log('Checking if should intercept transition to:', targetStatus);
    log('Has valid status:', hasValidStatus);
    
    return hasValidStatus;
  }

  // Função para mostrar dialog de apontamento
  async function showWorklogRegistrationDialog(issueKey, cfg) {
    return new Promise(async (resolve) => {
      const existingDialog = document.getElementById('worklog-registration-dialog');
      if (existingDialog) {
        existingDialog.remove();
      }

      // Busca apontamentos existentes
      const existingWorklogs = await getExistingWorklogs(issueKey);
      log('Apontamentos encontrados:', existingWorklogs);

      const overlay = document.createElement('div');
      overlay.id = 'worklog-registration-dialog';
      overlay.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0, 0, 0, 0.5); z-index: 10001; display: flex; align-items: center; justify-content: center; font-family: Arial, sans-serif;';

      const today = new Date();
      const dateStr = today.toISOString().split('T')[0];

      const dialog = document.createElement('div');
      dialog.style.cssText = 'background: white; padding: 25px; border-radius: 8px; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3); max-width: 600px; min-width: 550px; max-height: 80vh; overflow-y: auto;';

      // Constrói HTML com lista de apontamentos existentes
      let worklogsListHtml = '';
      if (existingWorklogs.length > 0) {
        const totalTimeSpent = existingWorklogs.reduce((total, worklog) => {
          // Converte timeSpent para minutos para somar
          const timeMatch = worklog.timeSpent.match(/(\d+)h\s*(\d+)m|(\d+)h|(\d+)m/);
          if (timeMatch) {
            const hours = parseInt(timeMatch[1] || timeMatch[3] || 0);
            const minutes = parseInt(timeMatch[2] || timeMatch[4] || 0);
            return total + (hours * 60) + minutes;
          }
          return total;
        }, 0);
        
        const totalHours = Math.floor(totalTimeSpent / 60);
        const totalMinutes = totalTimeSpent % 60;
        const totalTimeFormatted = totalHours > 0 ? `${totalHours}h ${totalMinutes}m` : `${totalMinutes}m`;
        
        worklogsListHtml = '<div style="margin-bottom: 20px; border: 1px solid #ddd; border-radius: 4px; padding: 15px; background: #f8f9fa;">' +
          '<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px;">' +
          '<h4 style="margin: 0; color: #172b4d;">📋 Apontamentos Existentes</h4>' +
          '<span style="background: #0052cc; color: white; padding: 4px 12px; border-radius: 12px; font-size: 12px; font-weight: bold;">Total: ' + totalTimeFormatted + '</span>' +
          '</div>';
        
        existingWorklogs.forEach((worklog, index) => {
          const typeColor = worklog.type === 'Teste' ? '#36b37e' : 
                           worklog.type === 'Code Review' ? '#ff5630' : '#0052cc';
          
          worklogsListHtml += '<div style="margin-bottom: 10px; padding: 12px; background: white; border-radius: 4px; border-left: 4px solid ' + typeColor + '; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">' +
            '<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">' +
            '<strong style="color: #172b4d;">' + worklog.author + '</strong>' +
            '<div style="display: flex; gap: 8px; align-items: center;">' +
            '<span style="background: ' + typeColor + '; color: white; padding: 2px 8px; border-radius: 12px; font-size: 11px; font-weight: bold;">' + worklog.type + '</span>' +
            '<span style="background: #f4f5f7; color: #5e6c84; padding: 2px 8px; border-radius: 12px; font-size: 11px;">⏱️ ' + worklog.timeSpent + '</span>' +
            '</div>' +
            '</div>' +
            '<div style="font-size: 13px; color: #5e6c84; margin-bottom: 8px;">' +
            '📅 ' + worklog.created +
            (worklog.originalWorklog?.id ? ' • ID: ' + worklog.originalWorklog.id : '') +
            '</div>' +
            '<div style="font-size: 14px; color: #172b4d; line-height: 1.4;">' + worklog.description + '</div>' +
            '</div>';
        });
        
        worklogsListHtml += '</div>';
      } else {
        worklogsListHtml = '<div style="margin-bottom: 20px; border: 1px solid #ffab00; border-radius: 4px; padding: 15px; background: #fffbf0;">' +
          '<div style="display: flex; align-items: center; color: #ff8b00;">' +
          '<span style="font-size: 18px; margin-right: 8px;">⚠️</span>' +
          '<strong>Nenhum apontamento encontrado nesta issue</strong>' +
          '</div>' +
          '<div style="font-size: 14px; color: #5e6c84; margin-top: 8px;">Registre seu primeiro apontamento abaixo</div>' +
          '</div>';
      }

      dialog.innerHTML = '<h3 style="margin: 0 0 20px 0; color: #172b4d;">✅ Registrar Apontamento</h3>' +
        '<div style="margin-bottom: 15px;"><strong>Issue:</strong> ' + issueKey + '</div>' +
        worklogsListHtml +
        '<div style="margin-bottom: 15px; padding: 10px; background: #f4f5f7; border-radius: 4px;">' +
        '<div id="selected-info" style="font-weight: bold; color: #172b4d;">Tipo: Desenvolvimento</div></div>' +
        '<div style="margin-bottom: 15px;"><label style="display: block; margin-bottom: 10px; font-weight: bold;">Tipo:</label>' +
        '<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">' +
        '<button type="button" class="worklog-type-btn selected" data-type="Desenvolvimento" style="padding: 8px 16px; border: 2px solid #0052cc; background: #0052cc; color: white; border-radius: 6px; cursor: pointer; font-size: 12px;">Desenvolvimento</button>' +
        '<button type="button" class="worklog-type-btn" data-type="Testes" style="padding: 8px 16px; border: 2px solid #36b37e; background: white; color: #36b37e; border-radius: 6px; cursor: pointer; font-size: 12px;">Testes</button>' +
        '<button type="button" class="worklog-type-btn" data-type="Reunião" style="padding: 8px 16px; border: 2px solid #ff5630; background: white; color: #ff5630; border-radius: 6px; cursor: pointer; font-size: 12px;">Reunião</button>' +
        '<button type="button" class="worklog-type-btn" data-type="Análise" style="padding: 8px 16px; border: 2px solid #6554c0; background: white; color: #6554c0; border-radius: 6px; cursor: pointer; font-size: 12px;">Análise</button>' +
        '</div></div>' +
        '<div style="margin-bottom: 15px;"><label style="display: block; margin-bottom: 5px; font-weight: bold;">Account:</label>' +
        '<select id="worklog-account" style="width: 100%; padding: 8px; border: 1px solid #ddd; border-radius: 4px;"><option value="Capex" selected>Capex</option><option value="Opex">Opex</option></select></div>' +
        '<div style="margin-bottom: 15px;"><label style="display: block; margin-bottom: 5px; font-weight: bold;">Data:</label>' +
        '<input type="date" id="worklog-date" value="' + dateStr + '" style="width: 100%; padding: 8px; border: 1px solid #ddd; border-radius: 4px;" /></div>' +
        '<div style="margin-bottom: 15px;"><label style="display: block; margin-bottom: 5px; font-weight: bold;">Tempo Estimado (opcional):</label>' +
        '<div style="display: flex; gap: 10px; align-items: center;">' +
        '<input type="number" id="worklog-estimated-hours" min="0" max="23" value="0" style="flex: 1; padding: 8px; border: 1px solid #ddd; border-radius: 4px;" /><span>h</span>' +
        '<input type="number" id="worklog-estimated-minutes" min="0" max="59" value="0" style="flex: 1; padding: 8px; border: 1px solid #ddd; border-radius: 4px;" /><span>m</span>' +
        '</div></div>' +
        '<div style="margin-bottom: 15px;"><label style="display: block; margin-bottom: 5px; font-weight: bold;">Tempo:</label>' +
        '<div style="margin-bottom: 10px;"><div style="display: flex; gap: 5px; margin-bottom: 8px;"><span style="font-size: 12px; font-weight: bold; color: #5e6c84;">Horas:</span></div>' +
        '<div style="display: flex; gap: 5px; flex-wrap: wrap;">' +
        '<button type="button" class="time-btn hours-btn selected" data-hours="1" style="padding: 6px 12px; border: 1px solid #0052cc; background: #0052cc; color: white; border-radius: 4px; cursor: pointer; font-size: 11px;">1h</button>' +
        '<button type="button" class="time-btn hours-btn" data-hours="2" style="padding: 6px 12px; border: 1px solid #ddd; background: white; border-radius: 4px; cursor: pointer; font-size: 11px;">2h</button>' +
        '<button type="button" class="time-btn hours-btn" data-hours="3" style="padding: 6px 12px; border: 1px solid #ddd; background: white; border-radius: 4px; cursor: pointer; font-size: 11px;">3h</button>' +
        '<button type="button" class="time-btn hours-btn" data-hours="4" style="padding: 6px 12px; border: 1px solid #ddd; background: white; border-radius: 4px; cursor: pointer; font-size: 11px;">4h</button>' +
        '<button type="button" class="time-btn hours-btn" data-hours="5" style="padding: 6px 12px; border: 1px solid #ddd; background: white; border-radius: 4px; cursor: pointer; font-size: 11px;">5h</button>' +
        '</div></div>' +
        '<div><div style="display: flex; gap: 5px; margin-bottom: 8px;"><span style="font-size: 12px; font-weight: bold; color: #5e6c84;">Minutos:</span></div>' +
        '<div style="display: flex; gap: 5px; flex-wrap: wrap;">' +
        '<button type="button" class="time-btn minutes-btn" data-minutes="10" style="padding: 6px 12px; border: 1px solid #ddd; background: white; border-radius: 4px; cursor: pointer; font-size: 11px;">10m</button>' +
        '<button type="button" class="time-btn minutes-btn" data-minutes="20" style="padding: 6px 12px; border: 1px solid #ddd; background: white; border-radius: 4px; cursor: pointer; font-size: 11px;">20m</button>' +
        '<button type="button" class="time-btn minutes-btn" data-minutes="30" style="padding: 6px 12px; border: 1px solid #ddd; background: white; border-radius: 4px; cursor: pointer; font-size: 11px;">30m</button>' +
        '<button type="button" class="time-btn minutes-btn" data-minutes="40" style="padding: 6px 12px; border: 1px solid #ddd; background: white; border-radius: 4px; cursor: pointer; font-size: 11px;">40m</button>' +
        '<button type="button" class="time-btn minutes-btn" data-minutes="50" style="padding: 6px 12px; border: 1px solid #ddd; background: white; border-radius: 4px; cursor: pointer; font-size: 11px;">50m</button>' +
        '</div></div>' +
        '<div style="margin-top: 10px; display: flex; gap: 10px; align-items: center;">' +
        '<input type="number" id="worklog-hours" min="0" max="23" value="1" style="flex: 1; padding: 8px; border: 1px solid #ddd; border-radius: 4px;" /><span>h</span>' +
        '<input type="number" id="worklog-minutes" min="0" max="59" value="0" style="flex: 1; padding: 8px; border: 1px solid #ddd; border-radius: 4px;" /><span>m</span>' +
        '</div></div>' +
        '<div style="margin-bottom: 20px;"><label style="display: block; margin-bottom: 5px; font-weight: bold;">Descrição:</label>' +
        '<textarea id="worklog-description" style="width: 100%; padding: 8px; border: 1px solid #ddd; border-radius: 4px; min-height: 60px;"></textarea></div>' +
        '<div style="display: flex; gap: 10px; justify-content: flex-end;">' +
        '<button id="worklog-cancel" style="background: #6b778c; color: white; border: none; padding: 10px 20px; border-radius: 4px; cursor: pointer;">Cancelar</button>' +
        '<button id="worklog-save" style="background: #36b37e; color: white; border: none; padding: 10px 20px; border-radius: 4px; cursor: pointer;">Registrar</button>' +
        '</div><div id="worklog-status" style="margin-top: 15px; padding: 10px; border-radius: 4px; display: none;"></div>';

      overlay.appendChild(dialog);
      document.body.appendChild(overlay);

      let selectedType = 'Desenvolvimento'; // Padrão já selecionado
      const saveButton = document.getElementById('worklog-save');

      // Gerenciamento dos botões de tipo
      document.querySelectorAll('.worklog-type-btn').forEach(button => {
        button.onclick = () => {
          document.querySelectorAll('.worklog-type-btn').forEach(btn => {
            btn.classList.remove('selected');
            btn.style.background = 'white';
            btn.style.color = btn.style.borderColor;
          });
          
          button.classList.add('selected');
          button.style.background = button.style.borderColor;
          button.style.color = 'white';
          
          selectedType = button.dataset.type;
          document.getElementById('selected-info').innerHTML = 'Tipo: ' + selectedType;
        };
      });

      // Gerenciamento dos botões de tempo
      const hoursInput = document.getElementById('worklog-hours');
      const minutesInput = document.getElementById('worklog-minutes');

      document.querySelectorAll('.hours-btn').forEach(button => {
        button.onclick = () => {
          // Remove seleção anterior dos botões de horas
          document.querySelectorAll('.hours-btn').forEach(btn => {
            btn.style.background = 'white';
            btn.style.borderColor = '#ddd';
            btn.style.color = '#172b4d';
          });
          
          // Marca o botão atual
          button.style.background = '#0052cc';
          button.style.borderColor = '#0052cc';
          button.style.color = 'white';
          
          // Atualiza o input
          hoursInput.value = button.dataset.hours;
        };
      });

      document.querySelectorAll('.minutes-btn').forEach(button => {
        button.onclick = () => {
          // Remove seleção anterior dos botões de minutos
          document.querySelectorAll('.minutes-btn').forEach(btn => {
            btn.style.background = 'white';
            btn.style.borderColor = '#ddd';
            btn.style.color = '#172b4d';
          });
          
          // Marca o botão atual
          button.style.background = '#36b37e';
          button.style.borderColor = '#36b37e';
          button.style.color = 'white';
          
          // Atualiza o input
          minutesInput.value = button.dataset.minutes;
        };
      });

      // Sincroniza inputs com botões quando digitado manualmente
      hoursInput.addEventListener('input', () => {
        document.querySelectorAll('.hours-btn').forEach(btn => {
          btn.style.background = 'white';
          btn.style.borderColor = '#ddd';
          btn.style.color = '#172b4d';
          
          if (btn.dataset.hours === hoursInput.value) {
            btn.style.background = '#0052cc';
            btn.style.borderColor = '#0052cc';
            btn.style.color = 'white';
          }
        });
      });

      minutesInput.addEventListener('input', () => {
        document.querySelectorAll('.minutes-btn').forEach(btn => {
          btn.style.background = 'white';
          btn.style.borderColor = '#ddd';
          btn.style.color = '#172b4d';
          
          if (btn.dataset.minutes === minutesInput.value) {
            btn.style.background = '#36b37e';
            btn.style.borderColor = '#36b37e';
            btn.style.color = 'white';
          }
        });
      });

      function showStatus(message, type = 'info') {
        const statusDiv = document.getElementById('worklog-status');
        statusDiv.innerHTML = message;
        statusDiv.style.display = 'block';
        statusDiv.style.background = type === 'error' ? '#ffebee' : '#e8f5e8';
        statusDiv.style.color = type === 'error' ? '#d32f2f' : '#2e7d32';
      }

      document.getElementById('worklog-cancel').onclick = () => {
        overlay.remove();
        resolve(false);
      };

      document.getElementById('worklog-save').onclick = async () => {
        const hours = parseInt(document.getElementById('worklog-hours').value) || 0;
        const minutes = parseInt(document.getElementById('worklog-minutes').value) || 0;
        const estimatedHours = parseInt(document.getElementById('worklog-estimated-hours').value) || 0;
        const estimatedMinutes = parseInt(document.getElementById('worklog-estimated-minutes').value) || 0;
        const description = document.getElementById('worklog-description').value.trim();
        const account = document.getElementById('worklog-account').value;
        const date = document.getElementById('worklog-date').value;

        if (hours === 0 && minutes === 0) {
          showStatus('Informe o tempo de trabalho.', 'error');
          return;
        }

        showStatus('Salvando apontamento...', 'info');
        saveButton.disabled = true;

        try {
          const timeSpentSeconds = (hours * 3600) + (minutes * 60);
          const estimatedSeconds = (estimatedHours * 3600) + (estimatedMinutes * 60);
          
          // Prepara descrição com tipo de trabalho
          const fullDescription = `[${selectedType}] ${description}`;
          
          // Prepara data de início no formato ISO com timezone
          const startedDate = new Date(date + 'T09:00:00.000+0000');
          
          // Dados completos para o worklog conforme API
          const worklogPayload = {
            description: description, // Descrição limpa
            timeSpentSeconds: timeSpentSeconds,
            started: startedDate.toISOString().replace('Z', '+0000'),
            account: account,
            workType: selectedType,
            estimatedSeconds: estimatedSeconds > 0 ? estimatedSeconds : null
          };
          
          log('Payload completo do worklog:', worklogPayload);
          
          // Cria o worklog via API do JIRA
          const result = await createWorklog(issueKey, worklogPayload);
          
          if (result.success) {
            showStatus('✅ Apontamento salvo com sucesso!', 'success');
            
            // Atualiza a lista de apontamentos na página
            setTimeout(() => {
              insertWorklogsIntoPage();
            }, 500);
            
            setTimeout(() => {
              overlay.remove();
              resolve(true);
            }, 1500);
          } else {
            throw new Error(result.error || 'Erro desconhecido ao salvar apontamento');
          }
        } catch (error) {
          showStatus('❌ Erro: ' + error.message, 'error');
          saveButton.disabled = false;
        }
      };

      overlay.onclick = (e) => {
        if (e.target === overlay) {
          overlay.remove();
          resolve(false);
        }
      };
    });
  }

  // Função para extrair issue key da URL
  function extractIssueKeyFromUrl() {
    const match = window.location.href.match(DEFAULTS.demandIdUrlRegex);
    return match ? match[1] : null;
  }

  // Função principal para verificar e bloquear transições
  async function checkTransitionAndBlock(element) {
    const targetStatus = extractTargetStatusFromLink(element);
    const issueKey = extractIssueKeyFromUrl();
    
    log('Checking transition:', targetStatus, 'for issue:', issueKey);
    
    // Mostra o dialog de apontamento
    const result = await showWorklogRegistrationDialog(issueKey, config);
    
    return result; // true = permite transição, false = bloqueia
  }

  // Função para extrair status de destino do link
  function extractTargetStatusFromLink(element) {
    try {
      const text = element.textContent || element.innerText || '';
      const title = element.title || element.getAttribute('aria-label') || '';
      
      return text.trim() || title.trim();
    } catch (error) {
      log('Error extracting status:', error);
      return null;
    }
  }

  let isProcessingClick = false;

  // Função para interceptar cliques
  function interceptClick(element) {
    element.addEventListener('click', async function(event) {
      // Evita processamento simultâneo
      if (isProcessingClick) {
        event.preventDefault();
        event.stopPropagation();
        log('Click blocked - already processing');
        return;
      }
      
      log('Click intercepted on:', element, 'text:', element.textContent?.trim());
      
      const targetStatus = extractTargetStatusFromLink(element);
      const issueKey = extractIssueKeyFromUrl();
      
      log('Extracted status:', targetStatus, 'issue:', issueKey);
      log('Config blockedStatuses:', config?.blockedStatuses);
      
      // Só previne o evento se realmente for um status bloqueado
      const shouldBlock = await shouldBlockTransition(targetStatus, config, element);
      if (targetStatus && issueKey && shouldBlock) {
        event.preventDefault();
        event.stopPropagation();
        
        log('*** BLOCKING TRANSITION ***', targetStatus);
        
        isProcessingClick = true;
        
        try {
          const canProceed = await checkTransitionAndBlock(element);
          
          if (canProceed) {
            log('Proceeding with original action');
            // Remove o listener antes de simular o clique para evitar loop
            element.removeEventListener('click', arguments.callee);
            
            // Simula o clique original sem interceptação
            const originalHref = element.href;
            if (originalHref) {
              window.location.href = originalHref;
            } else {
              // Para botões, dispara o evento de forma controlada
              const clickEvent = new MouseEvent('click', {
                bubbles: true,
                cancelable: true,
                view: window
              });
              element.dispatchEvent(clickEvent);
            }
          }
        } finally {
          isProcessingClick = false;
        }
      } else {
        log('Allowing click to proceed normally - not a blocked transition');
      }
    }, true);
  }

  // Função para anexar interceptadores
  function attachAll(cfg) {
    if (!cfg) return;
    
    config = cfg;
    log('Attaching interceptors with config:', cfg);

    // Seletores focados em transições de status/workflow
    const selectors = [
      'a[href*="action="]', // Ações do JIRA (transições)
      'button[data-operation-name]', // Botões de operação
      '.issue-workflow-transition a', // Links de transição de workflow
      '.transitions a', // Links em menus de transição
      '.workflow-transition', // Elementos de transição de workflow
      'a[title*="To "]', // Links com título "To [Status]"
      'a[title*="Para "]', // Links com título "Para [Status]"
      '.aui-dropdown2-trigger', // Triggers de dropdown (podem conter transições)
      '.dropdown-item a', // Itens de dropdown
      'a[href*="/secure/WorkflowUIDispatcher.jspa"]' // Dispatcher de workflow
    ];

    let totalElements = 0;
    
    selectors.forEach(selector => {
      const elements = document.querySelectorAll(selector);
      log(`Found ${elements.length} elements for selector: ${selector}`);
      totalElements += elements.length;
      
      elements.forEach(element => {
        if (!element.hasAttribute('data-intercepted')) {
          element.setAttribute('data-intercepted', 'true');
          log('Intercepting element:', element, 'text:', element.textContent?.trim());
          interceptClick(element);
        }
      });
    });
    
    log(`Total elements intercepted: ${totalElements}`);
  }

  // Inicialização
  function init() {
    log('Initializing extension...');
    
    chrome.storage.sync.get(DEFAULTS, (result) => {
      config = result;
      log('Config loaded:', config);
      
      attachAll(config);
      
      // Insere os apontamentos na página
      setTimeout(() => {
        insertWorklogsIntoPage();
      }, 1000);
      
      // Observer para novos elementos relacionados a workflow
      const observer = new MutationObserver((mutations) => {
        let shouldReattach = false;
        
        mutations.forEach((mutation) => {
          if (mutation.type === 'childList') {
            // Verifica se foram adicionados novos elementos relacionados a transições
            mutation.addedNodes.forEach((node) => {
              if (node.nodeType === Node.ELEMENT_NODE) {
                const element = node;
                
                // Verifica se o elemento ou seus filhos contêm transições
                if (element.matches && (
                  element.matches('a[href*="action="]') ||
                  element.matches('.workflow-transition') ||
                  element.matches('.transitions') ||
                  element.querySelector && (
                    element.querySelector('a[href*="action="]') ||
                    element.querySelector('.workflow-transition') ||
                    element.querySelector('.transitions')
                  )
                )) {
                  log('New workflow-related element detected:', element);
                  shouldReattach = true;
                }
              }
            });
          }
        });
        
        if (shouldReattach) {
          log('Reattaching interceptors due to workflow changes');
          setTimeout(() => {
            if (config) attachAll(config);
          }, 100);
        }
      });
      
      observer.observe(document.body, {
        childList: true,
        subtree: true
      });
      
      // Interceptador global para debug
      document.addEventListener('click', function(event) {
        const element = event.target;
        const text = element.textContent?.trim();
        const href = element.href;
        const title = element.title;
        
        if (text && (text.toLowerCase().includes('conclu') || text.toLowerCase().includes('cancel'))) {
          log('*** GLOBAL CLICK DETECTED ***');
          log('Element:', element);
          log('Text:', text);
          log('Href:', href);
          log('Title:', title);
          log('Has intercepted attribute:', element.hasAttribute('data-intercepted'));
        }
      }, true);
    });
  }

  // Aguarda o DOM estar pronto
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Expõe funções para debug
  window.__bloqueioApontamento = {
    config: () => config,
    reattach: () => attachAll(config),
    testDialog: () => showWorklogRegistrationDialog('TEST-123', config),
    testBlock: (status) => shouldBlockTransition(status, config),
    findElements: () => {
      const selectors = [
        'a[href*="action="]',
        'button[data-operation-name]',
        '.aui-button',
        '.issue-actions a',
        '.transitions a'
      ];
      
      selectors.forEach(selector => {
        const elements = document.querySelectorAll(selector);
        console.log(`${selector}: ${elements.length} elements`);
        elements.forEach(el => console.log('  -', el.textContent?.trim(), el));
      });
    },
    
    testPageInsertion: async function() {
      console.log('=== TESTING PAGE WORKLOG INSERTION ===');
      
      try {
        console.log('1. Analyzing page structure...');
        
        // Analisa a estrutura da página
        const detailsModule = document.querySelector('#details-module');
        const descriptionSection = document.querySelector('#description-module, .description-block, [id*="description"]');
        const customFieldModule = document.querySelector('#customfieldmodule');
        
        console.log('Details module found:', !!detailsModule);
        console.log('Description section found:', !!descriptionSection);
        console.log('Custom field module found:', !!customFieldModule);
        
        console.log('2. Testing insertWorklogsIntoPage...');
        await insertWorklogsIntoPage();
        
        console.log('3. Checking if worklogs section was inserted...');
        const worklogSection = document.getElementById('worklog-section-inserted');
        console.log('Worklog section found:', !!worklogSection);
        
        if (worklogSection) {
          console.log('Section classes:', worklogSection.className);
          console.log('Section position relative to other modules:');
          
          // Verifica posição relativa
          const allModules = document.querySelectorAll('.module');
          allModules.forEach((module, index) => {
            const isWorklogModule = module.id === 'worklog-section-inserted';
            console.log(`  Module ${index}: ${module.id || module.className} ${isWorklogModule ? '← WORKLOG MODULE' : ''}`);
          });
        }
        
        console.log('4. Page structure analysis:');
        const mainContent = document.querySelector('.issue-main-column, .issue-body-content, #issue-content');
        if (mainContent) {
          const children = Array.from(mainContent.children);
          children.forEach((child, index) => {
            const isWorklog = child.id === 'worklog-section-inserted';
            console.log(`  Child ${index}: ${child.tagName} ${child.id || child.className} ${isWorklog ? '← WORKLOG SECTION' : ''}`);
          });
        }
        
      } catch (error) {
        console.error('Error testing page insertion:', error);
      }
      
      console.log('=== END PAGE INSERTION TEST ===');
    },

    refreshPageWorklogs: async function() {
      console.log('Refreshing page worklogs...');
      await insertWorklogsIntoPage();
      console.log('Page worklogs refreshed');
    },
    
    testTransitionDetection: async function() {
      console.log('=== TESTING TRANSITION DETECTION ===');
      
      // Testa todos os links na página
      const allLinks = document.querySelectorAll('a');
      console.log(`Found ${allLinks.length} links total`);
      
      let transitionCount = 0;
      for (const link of allLinks) {
        const isTransition = await isStatusTransitionElement(link);
        if (isTransition) {
          transitionCount++;
          console.log(`Transition ${transitionCount}:`, {
            text: link.textContent?.trim(),
            href: link.href,
            title: link.title,
            element: link
          });
        }
      }
      
      console.log(`Found ${transitionCount} potential status transitions`);
      console.log('=== END TEST ===');
    },
    
    testClick: function(elementText) {
      const elements = Array.from(document.querySelectorAll('a, button')).filter(el => 
        el.textContent?.trim().toLowerCase().includes(elementText.toLowerCase())
      );
      
      if (elements.length > 0) {
        console.log('Simulating click on:', elements[0]);
        elements[0].click();
      } else {
        console.log('Element not found with text:', elementText);
      }
    },
    
    testAutoDialog: async function() {
      console.log('=== TESTING AUTO DIALOG LOGIC ===');
      
      const issueKey = extractIssueKeyFromUrl();
      console.log('Current issue:', issueKey);
      
      if (issueKey) {
        const worklogs = await getExistingWorklogs(issueKey);
        console.log('Existing worklogs:', worklogs);
        console.log('Should show dialog automatically:', worklogs.length === 0);
        
        // Testa diferentes status
        const testStatuses = ['concluída', 'in test', 'code review', 'analys', 'backlog', 'in dev'];
        
        for (const status of testStatuses) {
          const shouldIgnore = shouldIgnoreStatus(status);
          console.log(`Status "${status}": ${shouldIgnore ? 'IGNORED' : 'WILL SHOW DIALOG'}`);
        }
      }
      
      console.log('=== END AUTO DIALOG TEST ===');
    },
    
    testApiIntegration: async function() {
      console.log('=== TESTING JIRA API INTEGRATION ===');
      
      try {
        // Testa obter usuário atual
        console.log('1. Testing getCurrentUser...');
        const user = await getCurrentUser();
        console.log('Current user:', user);
        
        // Testa buscar worklogs
        const issueKey = extractIssueKeyFromUrl();
        if (issueKey) {
          console.log('2. Testing getExistingWorklogs for:', issueKey);
          const worklogs = await getExistingWorklogs(issueKey);
          console.log('Existing worklogs:', worklogs);
        } else {
          console.log('2. No issue key found in URL');
        }
        
        console.log('3. API endpoints being used:');
        console.log('- User info: /rest/api/2/myself');
        console.log('- Worklogs: /rest/api/2/issue/{issueKey}/worklog');
        console.log('- Create worklog: POST /rest/api/2/issue/{issueKey}/worklog');
        
      } catch (error) {
        console.error('Error testing API integration:', error);
      }
      
      console.log('=== END API INTEGRATION TEST ===');
    },
    
    testCreateWorklog: async function(timeHours = 1, description = 'Teste via extensão') {
      console.log('=== TESTING CREATE WORKLOG ===');
      
      const issueKey = extractIssueKeyFromUrl();
      if (!issueKey) {
        console.log('No issue key found in URL');
        return;
      }
      
      const worklogData = {
        description: `[Desenvolvimento] ${description}`,
        timeSpentSeconds: timeHours * 3600,
        started: new Date().toISOString().replace('Z', '+0000')
      };
      
      console.log('Creating worklog for:', issueKey);
      console.log('Worklog data:', worklogData);
      
      try {
        const result = await createWorklog(issueKey, worklogData);
        console.log('Create worklog result:', result);
      } catch (error) {
        console.error('Error creating worklog:', error);
      }
      
      console.log('=== END CREATE WORKLOG TEST ===');
    },
    log: log
  };
})();
