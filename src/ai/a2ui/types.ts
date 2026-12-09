/**
 * A2UI v1.0 Protocol Types (with v0.8 / v0.9 backward-compatible envelope shapes).
 * Declarative, schema-validated streaming UI from AI agents to native React components.
 */

export type A2uiCatalogId = 'basic' | 'wraeclast-poe2';

export type A2uiComponentType =
  // basic/v1 catalog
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
  // wraeclast-poe2/v1 domain catalog
  | 'BuildDiffCard'
  | 'PassiveNodeCard'
  | 'SkillLinkCard'
  | 'TradeSearchCard'
  | 'RegexCopyCard'
  | 'CheatsheetAlertCard';

export type A2uiActionFunction =
  | 'applyProposal'
  | 'rejectProposal'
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

/** A2UI v1.0 agent_to_renderer envelope */
export type A2uiV1Payload =
  | {
      type: 'createSurface';
      surfaceId: string;
      rootId?: string;
      supportedCatalogIds?: A2uiCatalogId[];
      dataModel?: Record<string, unknown>;
      components?: A2uiComponentNode[];
    }
  | {
      type: 'updateComponents';
      surfaceId: string;
      components: A2uiComponentNode[];
    }
  | {
      type: 'updateDataModel';
      surfaceId: string;
      path?: string;
      value?: unknown;
      dataModel?: Record<string, unknown>;
    }
  | {
      type: 'deleteSurface';
      surfaceId: string;
    };

export interface A2uiEnvelope {
  protocolVersion?: string;
  agent_to_renderer?: A2uiV1Payload;
  // v0.8 / v0.9 backward compatibility fields
  surfaceUpdate?: {
    surfaceId: string;
    components: Array<{
      id: string;
      component?: string;
      componentType?: string;
      children?: string[];
      properties?: Record<string, unknown>;
      props?: Record<string, unknown>;
    }>;
  };
  dataModelUpdate?: {
    surfaceId: string;
    path?: string;
    contents?: Record<string, unknown>;
    value?: unknown;
  };
  beginRendering?: {
    surfaceId: string;
    root: string;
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
