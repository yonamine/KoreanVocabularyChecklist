# Checklist de Vocabulário Coreano (사회통합프로그램 · 중간평가)

Página estática para marcar e acompanhar o vocabulário em coreano que você já conhece (**374 palavras** organizadas em 11 seções).

## Recursos

- **Checklist com salvamento automático** no navegador (`localStorage`).
- **Sincronização entre dispositivos via GitHub Gist secreto** (celular e computador sempre em sincronia, sem servidor externo).
- **Barra de progresso** geral e por seção.
- **Busca instantânea** em coreano (Hangul) ou português (ignora acentos).
- **Filtros rápidos**: Todas, Falta aprender e Já conheço.
- **Modo estudo ("Ocultar traduções")**: esconde os significados para testar sua memória antes de marcar.
- **Pronúncia em coreano** usando a síntese de voz do navegador.
- **Backup local (`.json`)** para exportar/importar manualmente.
- **Tema claro e escuro**.

## Como sincronizar entre celular e computador (GitHub Gist secreto)

1. Na página da checklist, clique no botão **Sincronizar** no topo.
2. Clique em **Criar token no GitHub ↗** (ele já abre com a permissão **apenas** de `gist` marcada) e gere o token.
3. Cole o token na janela **Sincronizar** e clique em **Conectar e sincronizar**.
   - Na primeira vez, a página cria automaticamente um **Gist secreto** (`korean-vocab-checklist-progress.json`) na sua conta do GitHub.
   - No celular ou outro computador, basta colar o **mesmo token**: a página encontra seu Gist secreto automaticamente e sincroniza suas marcações.

> O token fica salvo apenas no `localStorage` do seu navegador e nunca é gravado no repositório.

## Como ativar no GitHub Pages

1. Certifique-se de que o repositório está **Público** (no plano gratuito do GitHub, o GitHub Pages só funciona em repositórios públicos).
2. No repositório no GitHub, vá em **Settings → Pages**.
3. Em **Build and deployment → Source**, selecione **Deploy from a branch**.
4. Em **Branch**, escolha a branch padrão (`checklist-pages` ou `main`) e a pasta `/ (root)`, depois clique em **Save**.
5. Acesse: `https://yonamine.github.io/KoreanVocabularyChecklist/`

## Como editar ou adicionar palavras

Basta editar o arquivo `vocab-data.js` (pode ser diretamente pelo navegador no GitHub) e fazer commit. O GitHub Pages atualiza a página automaticamente.
