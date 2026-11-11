export interface DocumentVersion {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  fileName: string;
}

export interface DocumentVersionContent extends DocumentVersion {
  content: string;
}

export interface DocumentVersionTarget {
  todoId: string;
  fileName: string;
}
