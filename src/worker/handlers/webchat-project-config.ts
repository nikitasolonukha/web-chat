export type WebchatThemeConfig = {
  title: string;
  subtitle: string;
  welcomeText: string;
  placeholder: string;
  widgetLabel: string;
  widgetIcon: string;
  primaryColor: string;
  buttonColor: string;
  bubbleClientBg: string;
  bubbleClientText: string;
  bubbleSupportBg: string;
  bubbleSupportText: string;
  backgroundColor: string;
  surfaceColor: string;
  headerColor: string;
  incomingBubbleColor: string;
  outgoingBubbleColor: string;
};

const FALLBACK_CONFIG: WebchatThemeConfig = {
  title: 'Support',
  subtitle: 'We reply shortly',
  welcomeText: 'Hello! Send your question and we will respond in this chat.',
  placeholder: 'Type your message...',
  widgetLabel: 'Support',
  widgetIcon: '💬',
  primaryColor: '#2563eb',
  buttonColor: '#2563eb',
  bubbleClientBg: '#2563eb',
  bubbleClientText: '#ffffff',
  bubbleSupportBg: '#ffffff',
  bubbleSupportText: '#0f172a',
  backgroundColor: '#f3f6fb',
  surfaceColor: '#ffffff',
  headerColor: '#1d4ed8',
  incomingBubbleColor: '#ffffff',
  outgoingBubbleColor: '#2563eb',
};

const PROJECT_CONFIGS: Record<string, Partial<WebchatThemeConfig>> = {
  demo: {
    title: 'Support Demo',
    subtitle: 'We usually reply in a few minutes',
    welcomeText: 'Welcome to Demo support. Describe your issue and we will help.',
    placeholder: 'Type your message...',
    widgetLabel: 'Support',
    widgetIcon: '🛟',
    primaryColor: '#2563eb',
    buttonColor: '#2563eb',
    bubbleClientBg: '#2563eb',
    bubbleClientText: '#ffffff',
    bubbleSupportBg: '#ffffff',
    bubbleSupportText: '#0f172a',
    backgroundColor: '#f3f6fb',
    surfaceColor: '#ffffff',
    headerColor: '#1d4ed8',
    incomingBubbleColor: '#ffffff',
    outgoingBubbleColor: '#2563eb',
  },
  nightops: {
    title: 'NightOps Support',
    subtitle: 'Realtime incident desk',
    welcomeText: 'NightOps on duty. Share your issue and we will jump in.',
    placeholder: 'Describe the issue...',
    widgetLabel: 'NightOps',
    widgetIcon: '🌙',
    primaryColor: '#22c55e',
    buttonColor: '#16a34a',
    bubbleClientBg: '#14532d',
    bubbleClientText: '#ecfdf5',
    bubbleSupportBg: '#1f2937',
    bubbleSupportText: '#f3f4f6',
    backgroundColor: '#0b1220',
    surfaceColor: '#111827',
    headerColor: '#0f172a',
    incomingBubbleColor: '#1f2937',
    outgoingBubbleColor: '#14532d',
  },
};

export function resolveWebchatProjectConfig(projectId: string): WebchatThemeConfig {
  const projectSpecific = PROJECT_CONFIGS[projectId] || {};
  return {
    ...FALLBACK_CONFIG,
    ...projectSpecific,
  };
}

