(function(){
  const DEFAULTS = {
    cancelButtonSelector: 'button[aria-label="Cancel"], [data-testid^="issue-ops.transition#Cancel"], .btn-cancel, button.cancelar',
    baseUrl: 'https://jira.linx.com.br',
    apiTemplate: '{baseUrl}/rest/api/2/issue/{id}/worklog?maxResults=1',
    demandIdStrategy: 'url',
    demandIdUrlRegex: '/\\/browse\\/([A-Z][A-Z0-9]+-\\d+)/i',
    demandIdDomSelector: '[data-issue-key]',
    blockMessage: 'Esta issue possui worklogs (apontamentos) e não pode ser cancelada.',
    debug: false,
    worklogPageSize: 1000
  };

  const els = {
    cancelButtonSelector: document.querySelector('#cancelButtonSelector'),
    baseUrl: document.querySelector('#baseUrl'),
    apiTemplate: document.querySelector('#apiTemplate'),
    demandIdStrategy: document.querySelector('#demandIdStrategy'),
    demandIdUrlRegex: document.querySelector('#demandIdUrlRegex'),
    demandIdDomSelector: document.querySelector('#demandIdDomSelector'),
    blockMessage: document.querySelector('#blockMessage'),
    debug: document.querySelector('#debug'),
    worklogPageSize: document.querySelector('#worklogPageSize'),
    save: document.querySelector('#save')
  };

  chrome.storage.sync.get(DEFAULTS, cfg => {
    els.cancelButtonSelector.value = cfg.cancelButtonSelector;
    els.baseUrl.value = cfg.baseUrl;
    els.apiTemplate.value = cfg.apiTemplate;
    els.demandIdStrategy.value = cfg.demandIdStrategy;
    els.demandIdUrlRegex.value = cfg.demandIdUrlRegex.toString ? cfg.demandIdUrlRegex.toString() : cfg.demandIdUrlRegex;
    els.demandIdDomSelector.value = cfg.demandIdDomSelector;
    els.blockMessage.value = cfg.blockMessage;
    els.debug.checked = cfg.debug;
    els.worklogPageSize.value = cfg.worklogPageSize;
  });

  els.save.addEventListener('click', () => {
    const updated = {
      cancelButtonSelector: els.cancelButtonSelector.value.trim(),
      baseUrl: els.baseUrl.value.trim(),
      apiTemplate: els.apiTemplate.value.trim(),
      demandIdStrategy: els.demandIdStrategy.value,
      demandIdUrlRegex: els.demandIdUrlRegex.value.trim(),
      demandIdDomSelector: els.demandIdDomSelector.value.trim(),
      blockMessage: els.blockMessage.value.trim(),
      debug: els.debug.checked,
      worklogPageSize: parseInt(els.worklogPageSize.value) || 1000
    };
    chrome.storage.sync.set(updated, () => {
      els.save.textContent = 'Salvo ✓';
      setTimeout(()=> els.save.textContent = 'Salvar', 1200);
      
      // Força recarregamento das configurações no content script
      chrome.tabs.query({active: true, currentWindow: true}, (tabs) => {
        if (tabs[0] && tabs[0].url.includes('jira.linx.com.br')) {
          chrome.tabs.reload(tabs[0].id);
        }
      });
    });
  });
})();
