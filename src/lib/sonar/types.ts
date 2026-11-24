export type SonarMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  documentId?: string | null;
  source?: string;
  createdAt: string;
};

export type DocMeta = {
  id: string;
  title: string;
  kind: string;
  version: number;
  updatedAt: string;
  createdAt?: string;
  conversationId?: string | null;
};

export type SonarThread = {
  id: string;
  title: string;
  messages: SonarMessage[];
  documents: DocMeta[];
};

export type DocFull = DocMeta & { content: string };
