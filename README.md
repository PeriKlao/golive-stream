# 🚀 GoLive • Screen & Audio Live Stream

Compartilhamento de tela e áudio em tempo real via **WebRTC Peer-to-Peer**, sem cadastro.

---

## ⚡ Recursos Principais

- **Sem Necessidade de Login ou Cadastro**: Basta abrir o site, escolher o nome da sala (ou clicar em uma recente) e começar a usar.
- **Baixa latência**: conexão P2P quando a rede permite, com métricas reais de RTT no player.
- **Qualidade configurável**: 720p, 1080p ou 1440p, em 30/60 FPS. O consumo depende da máquina, rede e número de espectadores.
- **Som da Tela em Alta Fidelidade**: Captura o áudio do sistema/jogo/vídeo em som estéreo 48 kHz sem filtros que abafam o som.
- **Gravação Local com 1 Clique**: Botão "Gravar chamada" integrado que salva o vídeo e áudio diretamente no seu computador via `MediaRecorder`.
- **Chat e Notificações em Tempo Real**: Mensagens instantâneas via WebSockets / Socket.io.
- **Link de Acesso Rápido**: Botão "Compartilhar sala" copia o link direto (`http://localhost:3000/?room=SUA_SALA`) para qualquer amigo entrar na mesma hora.

---

## 🎮 Como Iniciar

1. Basta dar **duplo clique no arquivo [`iniciar.bat`](file:///C:/Users/exe/Documents/golive-stream/iniciar.bat)**.
2. O servidor iniciará e o seu navegador padrão abrirá automaticamente em `http://localhost:3000`.

*(Ou via terminal no diretório do projeto: `npm start`)*.

## Produção

WebRTC exige **HTTPS** fora de `localhost`. Publique o container atrás de um proxy HTTPS (Caddy, Nginx, Cloudflare ou a plataforma escolhida), mantenha WebSocket habilitado e configure um servidor **TURN**. Sem TURN, usuários atrás de CGNAT, redes móveis ou firewalls restritivos podem não conectar.

1. Copie `.env.example` para `.env` e preencha domínio e credenciais TURN.
2. Construa: `docker build -t golive-stream .`
3. Execute: `docker run --env-file .env -p 3000:3000 golive-stream`
4. Aponte o proxy HTTPS para a porta 3000 e teste `/healthz`.

O modo P2P envia uma cópia do vídeo para cada espectador. Por isso, o limite padrão é 8 pessoas por sala. Para transmissões maiores, use uma SFU como LiveKit, mediasoup ou Janus.

Variáveis principais: `PUBLIC_URL`, `ALLOWED_ORIGINS`, `MAX_ROOM_PARTICIPANTS`, `TURN_URL`, `TURN_USERNAME` e `TURN_CREDENTIAL`. O túnel temporário só inicia com `ENABLE_TUNNEL=true` e é indicado apenas para testes.

### Discloud

O projeto inclui `discloud.config` para publicação como site Node.js/Express. A Discloud encaminha o domínio para `0.0.0.0:8080`, que também é a porta padrão do servidor. O `iniciar.bat` define a porta `3000` apenas para uso local. O ID padrão é `golive-stream` e precisa ser alterado no arquivo se esse subdomínio já estiver ocupado.

Na integração GitHub da Discloud, configure `PUBLIC_URL` e `ALLOWED_ORIGINS` com a URL HTTPS final. Adicione também as três variáveis `TURN_*` como segredos para que o WebRTC funcione em redes restritas. Sites na Discloud exigem plano Platinum ou superior.

---

## 🔊 Dica para Transmitir o Som da Tela

Ao clicar no botão verde **"Transmitir Tela"**:
1. Na janela de seleção que o navegador exibir, escolha a **Tela Inteira** ou a **Aba** do seu jogo/vídeo.
2. **Importante:** Marque a caixa de seleção **"Compartilhar áudio do sistema"** (ou "Compartilhar áudio da aba") no rodapé da janela do navegador.
3. O status mudará imediatamente para **"Som da tela: Ativo (48kHz Estéreo)"** com indicador verde.
