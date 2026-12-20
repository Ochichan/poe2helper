export interface KakaoStaticItemEntry {
  id: string;
  category: string;
  nameKo: string;
  nameEn: string;
}

export interface KakaoStatTemplatePair {
  id: string;
  group: string;
  textKo: string;
  textEn: string;
}

export function parseTrade2SyncOptions(args: string[]): {
  stats?: boolean;
  'stats-current'?: boolean;
  'stats-en'?: string;
  'stats-ko'?: string;
  'verified-at'?: string;
};

export function joinTrade2StaticDictionaries(
  enPayload: unknown,
  krPayload: unknown,
): KakaoStaticItemEntry[];

export function joinTrade2StatTemplates(
  enPayload: unknown,
  krPayload: unknown,
): KakaoStatTemplatePair[];
