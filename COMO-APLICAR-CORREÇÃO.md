# INSTRUÇÕES PARA APLICAR A CORREÇÃO

## ⚠️ IMPORTANTE: A correção já foi aplicada no código, mas o Chrome ainda está usando a versão em cache.

### Para resolver definitivamente:

#### 1. **Recarregar a Extensão:**
   - Abra `chrome://extensions/`
   - Encontre "Bloqueio por Apontamento (Jira Server)"
   - Clique no ícone de reload (🔄) ou toggle OFF/ON

#### 2. **Limpar Cache (se necessário):**
   - Feche todas as abas do Jira
   - Pressione Ctrl+Shift+Delete
   - Selecione "Cache de imagens e arquivos"
   - Clique "Limpar dados"

#### 3. **Verificar se funcionou:**
   - Abra uma issue no Jira com worklogs
   - Abra o Console (F12)
   - Tente alterar o status
   - Deve aparecer logs como:
   ```
   [Bloqueio Apontamento] Checking if status is allowed: Concluída
   [Bloqueio Apontamento] Testing "Concluída" against regex...
   ```

#### 4. **Se ainda não funcionar:**
   - Desinstale a extensão
   - Reinstale carregando a pasta novamente

### 🎯 **O que foi corrigido:**
- Função `isAllowed()` agora converte strings para RegExp automaticamente
- Tratamento de erro robusto para evitar crashes
- Logs detalhados para debug

### ✅ **Resultado esperado:**
A extensão deve interceptar tentativas de alterar status e mostrar alerta de confirmação com tempo de worklogs.
