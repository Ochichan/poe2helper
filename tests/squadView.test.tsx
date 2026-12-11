import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AppStore } from '../src/store/useAppStore';
import { SquadView } from '../src/views/SquadView';

function storeFixture(room: { name: string; inviteCode: string; maxMembers: number } | null): AppStore {
  return {
    squadUser: null,
    serverUrl: 'http://127.0.0.1:8787',
    squadRoom: room,
    squadMembers: [],
    sharedItems: [],
    launchChecklist: [],
    setAuthModalOpen: () => {},
    createSquadRoom: async () => {},
    joinSquadRoom: async () => {},
    importSharedItem: () => {},
    toggleLaunchCheck: () => {},
    pushToast: () => {},
  } as unknown as AppStore;
}

describe('squad room invite UI', () => {
  it('does not advertise or copy a placeholder invite before a real room exists', () => {
    const html = renderToStaticMarkup(<SquadView store={storeFixture(null)} />);
    expect(html).not.toContain('wraeclast10');
    expect(html).toContain('파티 방 생성 후 초대코드 복사');
    expect(html).toContain('현재 방 코드 <strong class="mono"');
    expect(html).toContain('>—</strong>');
  });

  it('shows the server-issued invite code for an active room', () => {
    const html = renderToStaticMarkup(
      <SquadView store={storeFixture({ name: '출시 파티', inviteCode: 'wl-real123', maxMembers: 6 })} />,
    );
    expect(html).toContain('wl-real123');
    expect(html).toContain('파티 초대코드 복사');
    expect(html).not.toContain('파티 방 생성 후 초대코드 복사');
  });
});
