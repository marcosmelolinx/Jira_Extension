# Bloqueio por Apontamento - Troubleshooting

## Problema: "Não está funcionando quando altero o status"

### Possíveis causas e soluções:

#### 1. **Verificar se a extensão está carregada**
- Abra o Console do Desenvolvedor (F12)
- Procure por mensagens com `[Bloqueio Apontamento]`
- Se não houver mensagens, a extensão pode não estar ativa

#### 2. **Verificar seletores CSS**
- Os seletores podem ter mudado na versão do Jira
- No console, execute: `__bloqueioApontamento.testSelector('a.issueaction-workflow-transition')`
- Deve retornar os elementos de transição encontrados

#### 3. **Verificar extração do status**
- No console, teste: `__bloqueioApontamento.testExtraction(element)`
- Substitua `element` por um elemento de transição específico

#### 4. **Verificar issue key**
- A extensão precisa detectar a issue key da URL
- URL deve estar no formato: `/browse/PROJETO-123`

#### 5. **Verificar permissões da API**
- A extensão precisa acessar a API do Jira
- Verifique se não há erros de CORS no console

### Debugging

#### Ativar modo debug:
```javascript
// No console do navegador:
chrome.storage.sync.set({ debug: true });
// Recarregue a página
```

#### Testar manualmente:
```javascript
// No console:
const config = __bloqueioApontamento.config();
__bloqueioApontamento.reattach();
```

#### Verificar elementos encontrados:
```javascript
// No console:
const config = __bloqueioApontamento.config();
const elements = document.querySelectorAll(config.transitionAnchorsSelector);
console.log('Elementos encontrados:', elements.length, elements);
```

### Melhorias implementadas na v1.3.0:

1. **Seletores expandidos**: Mais seletores CSS para cobrir diferentes tipos de botões
2. **Debug detalhado**: Logs extensivos para identificar problemas
3. **Melhor timing**: Aguarda carregamento da página e usa debounce
4. **Prevenção melhorada**: Múltiplas formas de prevenir o evento
5. **Extração robusta**: Múltiplas estratégias para extrair o status de destino
6. **Página de teste**: arquivo `test.html` para testar a extensão

### Como testar:

1. Abra o arquivo `test.html` no navegador
2. Clique em "Simular URL do Jira"
3. Clique em "Testar Extensão"
4. Teste os botões simulados
5. Verifique o console para logs detalhados

### Configuração de debug permanente:

Adicione no `options.html`:
- Campo para ativar/desativar debug
- Botão para testar conexão com API
- Display dos seletores ativos

### Se ainda não funcionar:

1. Verifique se a URL do Jira está correta nas configurações
2. Teste com diferentes tipos de transição
3. Verifique se há JavaScript conflitante na página
4. Tente recarregar a extensão no Chrome
5. Verifique os logs no Console para erros específicos
