<div align="center">
  <img src="public/logo.png" alt="GoLive Logo" width="88" />
  <h1>GoLive • Screen & Audio Live Stream</h1>
  <p>
    Compartilhamento de tela e áudio em tempo real via <strong>WebRTC Peer-to-Peer</strong>, sem cadastro e sem login.
  </p>

  <p>
    <img src="https://img.shields.io/badge/Node.js-22+-339933?logo=node.js&logoColor=white" alt="Node.js" />
    <img src="https://img.shields.io/badge/WebRTC-P2P-333333?logo=webrtc&logoColor=white" alt="WebRTC" />
    <img src="https://img.shields.io/badge/Socket.io-4.7-010101?logo=socket.io&logoColor=white" alt="Socket.io" />
    <img src="https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white" alt="Docker" />
    <img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License" />
  </p>
</div>

---

## ⚡ Recursos Principais

- **Zero cadastro ou login:** abra o app, escolha o nome da sala e comece a transmitir na hora.
- **Salas públicas e privadas:** crie salas abertas ou proteja o acesso com **senha / PIN**.
- **Baixa latência (WebRTC P2P):** conexão direta ponto a ponto quando a rede permite, com métricas ao vivo de **FPS, resolução e latência (RTT)** no player.
- **Qualidade configurável:** suporte a **720p, 1080p ou 1440p** em **30 ou 60 FPS**.
- **Áudio do sistema em alta fidelidade:** captura o som de jogos, vídeos ou abas em **48 kHz estéreo**.
- **Gravação local com 1 clique:** salve a transmissão diretamente no seu computador usando `MediaRecorder`.
- **Chat e presença em tempo real:** mensagens instantâneas, lista de participantes, status de microfone/áudio e link direto de convite (`/room/<id>`).
- **Layout responsivo:** interface adaptada para desktop e dispositivos móveis.
- **Pronto para produção:** proteção com `helmet` (CSP), compressão gzip (`compression`), `express-rate-limit`, sanitização de entradas e healthcheck em `/healthz`.

---

## 🚀 Como Rodar Localmente

### Pré-requisitos
- [Node.js](https://nodejs.org/) 18+ (recomendado **Node.js 22**)

### Opção 1: Windows (1 clique)
1. Dê duplo clique em [`iniciar.bat`](./iniciar.bat).
2. O script instala as dependências automaticamente (se necessário), inicia o servidor na porta `3000` e abre `http://localhost:3000` no navegador.

### Opção 2: Terminal (Windows / Linux / macOS)
```bash
git clone https://github.com/SEU_USUARIO/golive-stream.git
cd golive-stream
npm install
npm start
```
Por padrão, o servidor sobe na porta `8080` (`http://localhost:8080`). Para usar outra porta localmente, defina `GOLIVE_PORT`:
```bash
GOLIVE_PORT=3000 npm start
```

---

## 🐳 Deploy em Produção (Docker)

> [!IMPORTANT]
> **WebRTC exige HTTPS** fora de `localhost`. Publique o container atrás de um proxy reverso com HTTPS (Caddy, Nginx, Cloudflare ou sua plataforma de hospedagem), mantenha **WebSocket** habilitado e configure um servidor **TURN** para garantir conexão em redes móveis, CGNAT e firewalls restritivos.

1. Copie o arquivo de exemplo e preencha suas variáveis:
   ```bash
   cp .env.example .env
   ```
2. Construa e execute o container:
   ```bash
   docker build -t golive-stream .
   docker run -d --name golive-stream --env-file .env -p 8080:8080 golive-stream
   ```
3. Aponte seu proxy HTTPS para a porta `8080` e valide em `/healthz`.

### Deploy na Discloud
O repositório inclui [`discloud.config`](./discloud.config) pronto para publicação como site Node.js/Express na porta `8080`.
- Altere o campo `ID` em `discloud.config` para o subdomínio desejado.
- Configure `PUBLIC_URL`, `ALLOWED_ORIGINS` e as variáveis `TURN_*` como variáveis de ambiente na plataforma.

---

## ⚙️ Variáveis de Ambiente

Consulte [`.env.example`](./.env.example) para um modelo completo:

| Variável | Padrão | Descrição |
| :--- | :--- | :--- |
| `GOLIVE_PORT` | `8080` | Porta HTTP do servidor (o `iniciar.bat` usa `3000` localmente). |
| `PUBLIC_URL` | — | URL HTTPS pública usada ao copiar links de convite. |
| `ALLOWED_ORIGINS` | — | Origens permitidas para CORS no Socket.io (separadas por vírgula). |
| `MAX_ROOM_PARTICIPANTS` | `8` | Limite de participantes por sala (mínimo `2`). |
| `ROOM_TTL_MS` | `300000` | Tempo (ms) para remover uma sala vazia da memória. |
| `TURN_URL` | — | URLs `turn:` / `turns:` separadas por vírgula. |
| `TURN_USERNAME` | — | Usuário do servidor TURN. |
| `TURN_CREDENTIAL` | — | Senha/credencial do servidor TURN. |
| `ENABLE_TUNNEL` | `false` | Se `true`, tenta abrir um túnel temporário via `cloudflared` (apenas testes). |

> **Nota sobre escala:** no modo P2P, quem transmite envia um fluxo de vídeo para cada espectador. Por isso, o limite padrão é **8 pessoas por sala**. Para audiências maiores, recomenda-se uma arquitetura SFU (como LiveKit, mediasoup ou Janus).

---

## 🔊 Dica para Transmitir o Áudio da Tela

Ao clicar em **"Transmitir Tela"**:
1. Escolha a **Tela Inteira** ou a **Aba** do jogo/vídeo.
2. Marque a opção **"Compartilhar áudio do sistema"** (ou **"Compartilhar áudio da aba"**) na janela do navegador.
3. O indicador mudará para **Ativo (48 kHz Estéreo)**.

---

## 📁 Estrutura do Projeto

```text
golive-stream/
├── public/
│   ├── index.html       # Interface principal (lobby, sala, player e chat)
│   ├── app.js           # Lógica WebRTC P2P, Socket.io, gravação e métricas
│   ├── style.css        # Estilos (dark theme + layout responsivo)
│   └── logo.png         # Ícone da aplicação
├── server.js            # Servidor Express + sinalização Socket.io + APIs
├── Dockerfile           # Build multi-stage leve (Node 22 Alpine)
├── discloud.config      # Configuração de deploy para Discloud
├── iniciar.bat          # Atalho de inicialização rápida no Windows
├── .env.example         # Modelo de variáveis de ambiente
└── package.json         # Dependências e scripts
```

### Endpoints úteis
- `GET /healthz` — Status do servidor, uptime e total de salas ativas.
- `GET /api/stats` — Usuários online e lista de salas públicas ativas.
- `GET /api/server-info` — URLs de compartilhamento e configuração ICE/STUN/TURN.
- `GET /room/:id` — Acesso direto a uma sala específica.

---

## 🤝 Contribuindo

Contribuições são bem-vindas! Para colaborar:

1. Faça um fork do projeto e crie uma branch para sua alteração (`git checkout -b feat/minha-melhoria`).
2. Instale as dependências e valide a sintaxe localmente:
   ```bash
   npm install
   npm run check
   npm start
   ```
3. Envie suas alterações e abra um **Pull Request** descrevendo o que foi modificado.

---

## 📄 Licença

Este projeto está sob a licença **MIT**. Consulte o arquivo [LICENSE](./LICENSE) para mais detalhes.
