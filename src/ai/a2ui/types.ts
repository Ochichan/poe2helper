export type A2uiCatalogId = 'basic' | 'wraeclast-poe2';

export type A2uiComponentType =
  | 'Column'
  | 'Row'
  | 'Card'
  | 'Text'
  | 'Badge'
  | 'Divider'
  | 'MetricGrid'
  | 'Table'
  | 'Alert'
  | 'Button'
  | 'TextField'
  | 'Select'
  | 'ChoiceChips'
  | 'Toggle'
  | 'Slider'
  | 'BuildDiffCard'
  | 'BuildAuditCard'
  | 'PassiveNodeCard'
  | 'SkillLinkCard'
  | 'TradeSearchCard'
  | 'RegexCopyCard'
  | 'CheatsheetAlertCard';

export type A2uiActionFunction =
  | 'applyProposal'
  | 'rejectProposal'
  | 'deleteProposal'
  | 'rebaseProposal'
  | 'compareProposal'
  | 'previewProposalOnTree'
  | 'undoLastBuildChange'
  | 'jumpToTreeNode'
  | 'navigateView'
  | 'copyText'
  | 'saveRegexQuickslot'
  | 'openOfficialTradeUrl'
  | 'submitFormReply'
  | 'askFollowUp';

export interface A2uiCallSpec {
  function: A2uiActionFunction;
  arguments?: Record<string, unknown>;
}

export interface A2uiComponentNode {
  id: string;
  '@catalogId'?: A2uiCatalogId;
  componentType: A2uiComponentType | string;
  children?: string[];
  properties?: Record<string, unknown>;
}

export interface A2uiSurfaceState {
  surfaceId: string;
  protocolVersion: string;
  rootId: string;
  supportedCatalogIds: A2uiCatalogId[];
  components: Record<string, A2uiComponentNode>;
  dataModel: Record<string, unknown>;
  ready: boolean;
}

export type A2uiV1Payload =
  | {
      type: 'createSurface';
      surfaceId: string;
      rootId?: string;
      root?: string;
      catalogId?: string;
      supportedCatalogIds?: A2uiCatalogId[];
      dataModel?: Record<string, unknown>;
      components?: A2uiComponentNode[];
    }
  | {
      type: 'updateComponents';
      surfaceId: string;
      rootId?: string;
      root?: string;
      components: A2uiComponentNode[];
    }
  | {
      type: 'updateDataModel';
      surfaceId: string;
      path?: string;
      value?: unknown;
      dataModel?: Record<string, unknown>;
      contents?: Record<string, unknown> | unknown[];
    }
  | {
      type: 'deleteSurface';
      surfaceId: string;
    };

export interface A2uiEnvelope {
  protocolVersion?: string;
  version?: string;
  type?: A2uiV1Payload['type'];
  surfaceId?: string;
  rootId?: string;
  root?: string;
  catalogId?: string;
  supportedCatalogIds?: A2uiCatalogId[];
  dataModel?: Record<string, unknown>;
  components?: unknown[];
  path?: string;
  value?: unknown;
  contents?: Record<string, unknown> | unknown[];
  agent_to_renderer?: A2uiV1Payload;
  createSurface?: {
    surfaceId: string;
    rootId?: string;
    root?: string;
    catalogId?: string;
    supportedCatalogIds?: A2uiCatalogId[];
    dataModel?: Record<string, unknown>;
    components?: unknown[];
  };
  updateComponents?: {
    surfaceId: string;
    rootId?: string;
    root?: string;
    components: unknown[];
  };
  updateDataModel?: {
    surfaceId: string;
    path?: string;
    value?: unknown;
    dataModel?: Record<string, unknown>;
    contents?: Record<string, unknown> | unknown[];
  };
  surfaceUpdate?: {
    surfaceId: string;
    root?: string;
    rootId?: string;
    components: Array<Record<string, unknown>>;
  };
  dataModelUpdate?: {
    surfaceId: string;
    path?: string;
    contents?: Record<string, unknown> | unknown[];
    dataModel?: Record<string, unknown>;
    value?: unknown;
  };
  beginRendering?: {
    surfaceId: string;
    root?: string;
    rootId?: string;
  };
  deleteSurface?: {
    surfaceId: string;
  };
}

export interface A2uiActionDispatch {
  surfaceId: string;
  call: A2uiCallSpec;
  resolvedArgs: Record<string, unknown>;
}
