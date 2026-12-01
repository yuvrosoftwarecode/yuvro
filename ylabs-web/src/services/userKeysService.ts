import { yhubApiAuthUtil } from "@/utils/RestApiAuthUtil";

export interface UserAIKeyItem {
  id: string;
  provider: "openai" | "gemini" | "anthropic" | "deepseek";
  key_hint: string;
  is_active: boolean;
  is_valid: boolean;
  last_tested_at?: string | null;
  error_message?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface TestRawKeyResponse {
  is_valid: boolean;
  error_message?: string;
}

export const BYOK_KEYS_UPDATED_EVENT = "byok-keys-updated";

const notifyKeysUpdated = () => {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(BYOK_KEYS_UPDATED_EVENT));
  }
};

export const userKeysService = {
  async getKeys(): Promise<UserAIKeyItem[]> {
    try {
      const data = await yhubApiAuthUtil.get<UserAIKeyItem[] | { results: UserAIKeyItem[] }>(
        "/user-keys/"
      );
      if (Array.isArray(data)) {
        return data;
      }
      return data?.results || [];
    } catch (err) {
      console.warn("Failed to fetch user AI keys", err);
      return [];
    }
  },

  async saveKey(provider: string, apiKey: string): Promise<UserAIKeyItem> {
    const res = await yhubApiAuthUtil.post<UserAIKeyItem>("/user-keys/", {
      provider,
      api_key: apiKey.trim(),
    });
    notifyKeysUpdated();
    return res;
  },

  async deleteKey(id: string): Promise<void> {
    await yhubApiAuthUtil.delete(`/user-keys/${id}/`);
    notifyKeysUpdated();
  },

  async testStoredKey(id: string): Promise<UserAIKeyItem> {
    const res = await yhubApiAuthUtil.post<UserAIKeyItem>(`/user-keys/${id}/test/`);
    notifyKeysUpdated();
    return res;
  },

  async testRawKey(provider: string, apiKey: string): Promise<TestRawKeyResponse> {
    return await yhubApiAuthUtil.post<TestRawKeyResponse>("/user-keys/test_key/", {
      provider,
      api_key: apiKey.trim(),
    });
  },

  async toggleActive(id: string, isActive: boolean): Promise<UserAIKeyItem> {
    const res = await yhubApiAuthUtil.patch<UserAIKeyItem>(`/user-keys/${id}/`, {
      is_active: isActive,
    });
    notifyKeysUpdated();
    return res;
  },
};
