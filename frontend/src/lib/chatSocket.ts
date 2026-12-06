import { apiPost, type ChatMessage } from "./api";

type Callback<T> = (data: T) => void;

export class ChatSocket {
  private socket: WebSocket | null = null;
  private reconnectAttempts = 0;
  private heartbeatTimer: number | null = null;
  private readonly maxReconnectAttempts = 5;
  private readonly reconnectInterval = 3000;
  private readonly heartbeatInterval = 30000;
  private connecting = false;

  private chatCallbacks: Callback<ChatMessage>[] = [];
  private noticeCallbacks: Callback<ChatMessage>[] = [];
  private friendCallbacks: Callback<ChatMessage>[] = [];
  private statusCallbacks: Callback<boolean>[] = [];
  private forceOfflineCallbacks: Callback<ChatMessage>[] = [];
  private manualClose = false;

  constructor(
    private readonly token: string,
    private readonly userId: string,
  ) {}

  async connect() {
    if (this.connecting || this.socket?.readyState === WebSocket.OPEN) {
      return;
    }

    this.manualClose = false;
    this.connecting = true;

    try {
      const response = await apiPost<{ ticket: string }>("/userInfo/ws-ticket");
      if (response.code !== 200 || !response.data?.ticket) {
        throw new Error(response.message || response.msg || "获取 WebSocket 连接票据失败");
      }
      if (this.manualClose) {
        this.connecting = false;
        return;
      }

      const wsProtocol = window.location.protocol === "https:" ? "wss" : "ws";
      const configuredBase = import.meta.env.VITE_WS_URL?.trim();
      const wsBase = configuredBase || `${wsProtocol}://${window.location.hostname}:5051`;
      const wsPath = wsBase.endsWith("/ws") ? wsBase : `${wsBase.replace(/\/$/, "")}/ws`;
      const wsUrl = `${wsPath}?ticket=${encodeURIComponent(response.data.ticket)}`;
      this.socket = new WebSocket(wsUrl);
      this.socket.onopen = () => this.handleOpen();
      this.socket.onmessage = (event) => this.handleMessage(event);
      this.socket.onclose = () => this.handleClose();
      this.socket.onerror = () => this.emitStatus(false);
    } catch (error) {
      this.connecting = false;
      console.error("创建 WebSocket 连接失败:", error);
      this.emitStatus(false);
      this.scheduleReconnect();
    }
  }

  disconnect() {
    this.manualClose = true;
    this.connecting = false;
    this.stopHeartbeat();
    this.socket?.close();
    this.socket = null;
  }

  isConnected() {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  onChatMessage(callback: Callback<ChatMessage>) {
    this.chatCallbacks.push(callback);
  }

  onSystemNotice(callback: Callback<ChatMessage>) {
    this.noticeCallbacks.push(callback);
  }

  onFriendRequest(callback: Callback<ChatMessage>) {
    this.friendCallbacks.push(callback);
  }

  onStatus(callback: Callback<boolean>) {
    this.statusCallbacks.push(callback);
  }

  onForceOffline(callback: Callback<ChatMessage>) {
    this.forceOfflineCallbacks.push(callback);
  }

  private handleOpen() {
    this.connecting = false;
    this.reconnectAttempts = 0;
    this.emitStatus(true);
    this.startHeartbeat();
  }

  private handleMessage(event: MessageEvent) {
    const message = JSON.parse(event.data) as ChatMessage;
    switch (message.messageType) {
      case 1:
        this.noticeCallbacks.forEach((callback) => callback(message));
        break;
      case 2:
        this.chatCallbacks.forEach((callback) => callback(message));
        break;
      case 3:
        this.friendCallbacks.forEach((callback) => callback(message));
        break;
      case 7:
        this.manualClose = true;
        this.stopHeartbeat();
        this.forceOfflineCallbacks.forEach((callback) => callback(message));
        this.socket?.close();
        break;
      default:
        this.chatCallbacks.forEach((callback) => callback(message));
    }
  }

  private handleClose() {
    this.connecting = false;
    this.emitStatus(false);
    this.stopHeartbeat();
    if (this.manualClose) {
      return;
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect() {
    if (this.manualClose || this.reconnectAttempts >= this.maxReconnectAttempts) {
      return;
    }
    this.reconnectAttempts += 1;
    window.setTimeout(() => void this.connect(), this.reconnectInterval);
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      if (this.isConnected()) {
        this.socket?.send(JSON.stringify({ type: "heartbeat", timestamp: Date.now() }));
      }
    }, this.heartbeatInterval);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private emitStatus(connected: boolean) {
    this.statusCallbacks.forEach((callback) => callback(connected));
  }
}
