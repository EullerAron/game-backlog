# Como publicar o Game Backlog

Estes passos são feitos **na sua máquina** (precisam da sua conta do GitHub).
Rode tudo no PowerShell, dentro da pasta do projeto.

## 1. Gerar o build final

O `.millennium/` (frontend compilado) precisa ir junto no repositório para o
plugin instalar pronto.

```powershell
cd "C:\Users\Euller\Documents\Claude\Projects\Jogos zerados steam\game-backlog"
bun install
bun run build
```

## 2. Inicializar o repositório e commitar

```powershell
git init -b main
git add -A
git commit -m "Game Backlog v1.0.0"
```

> Confira que o `.millennium/` entrou no commit (`git status` deve estar limpo) e
> que o `node_modules/` ficou de fora (ele está no `.gitignore`).

## 3. Criar o repositório no GitHub e enviar

1. Em https://github.com/new, crie um repositório **público** chamado
   `game-backlog`. **Não** marque "Add a README" (o projeto já tem um).
2. Conecte e envie:

```powershell
git remote add origin https://github.com/SEU_USUARIO/game-backlog.git
git push -u origin main
```

## 4. Submeter à loja do Millennium (PluginDatabase)

A loja referencia o seu repositório como *submodule*, preso a um commit, e
audita o código antes de liberar.

1. Dê **Fork** em https://github.com/SteamClientHomebrew/PluginDatabase.
2. Clone o seu fork e adicione o seu plugin como submodule:

```powershell
git clone https://github.com/SEU_USUARIO/PluginDatabase.git
cd PluginDatabase
git submodule add https://github.com/SEU_USUARIO/game-backlog plugins/game-backlog
git commit -am "Add Game Backlog plugin"
git push
```

3. Abra um **Pull Request** do seu fork para
   `SteamClientHomebrew/PluginDatabase`. A equipe audita; aprovado e mesclado, o
   plugin aparece em https://steambrew.app/plugins com um ID de instalação.

## 5. Publicar atualizações depois

Quando mudar o plugin: faça `bun run build`, commit e push no repositório do
**game-backlog**. Depois, no seu fork da **PluginDatabase**, avance o ponteiro do
submodule e abra um novo PR (cada atualização é auditada de novo):

```powershell
cd PluginDatabase
git submodule update --remote plugins/game-backlog
git commit -am "Update Game Backlog"
git push
```

---

**Alternativa sem a loja:** você não precisa da PluginDatabase para compartilhar.
Basta gerar o `.zip` (ver README, seção "Gerar o .zip para distribuir") e mandar
para quem quiser — é só extrair em `...\Steam\plugins\` e ativar.
