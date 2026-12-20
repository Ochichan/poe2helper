# 1.0 전직 미리보기 출처 기록

2026-12-10 KST에 GGG가 공개한 1.0.0 패치 노트와 원본 CDN 이미지를 확인했다.

## 기준 문서

- GGG 영문 패치 노트: <https://pathofexile2.com/community/post/683>
- 공개 구조화 원문: <https://pathofexile2.com/internal-api/community/posts/683>
- 카카오게임즈 공식 한국어 패치 노트: <https://poe2.kakaogames.com/community/post/1278>
- GGG 공식 한국어 번역 번들: <https://web.poecdn.com/dist/ko_KR.34668c5bb60f.json>

한국어 패치 노트의 공식 전직명은 `나이트`, `마스터 앳 암즈`, `어쌔신`, `인필트레이터`다. 두 패치 노트의 구조화 본문이 같은 GGG CDN 원본 이미지 11장을 가리킨다.

## 원본 이미지와 SHA-256

- Knight 1: <https://web.poecdn.com/public/news/2026-12-08/Knight1.png>
  - `0db4e1838a356595196855d4a135f6f55ec0940a0f41d50baf70527cc5bbb5df`
- Knight 2: <https://web.poecdn.com/public/news/2026-12-08/Knight2.png>
  - `68dacfe1455c561a15923cb6cd63aa9933c1d88de4565f5fc4b1f4201d2cf203`
- Master at Arms 1: <https://web.poecdn.com/public/news/2026-12-10/Master1.png>
  - `9e8bc348f332582327219554d078dc48a61f2f5b6f075edeca9e3dcb68c95386`
- Master at Arms 2: <https://web.poecdn.com/public/news/2026-12-10/Master2.png>
  - `1cded78922a4fa6f711c0e70ae1fcc729710a7ee5abfdca11262d4d571f2f887`
- Master at Arms 3: <https://web.poecdn.com/public/news/2026-12-10/Master3.png>
  - `6c71011104e8c78ceb42ba5c7e73bcc657d73b361b34aeb85edb3b4d767893cd`
- Master at Arms 4: <https://web.poecdn.com/public/news/2026-12-10/Master4.png>
  - `c5eaabe9cf5e77c848bf483454aaf093d9e4e6ee1ea1325187bec287ff885ca9`
- Master at Arms 5: <https://web.poecdn.com/public/news/2026-12-10/Master5.png>
  - `ca7df77d9cb2fbd0206819d1e38c02bd291312c1935332a17da821c981359faa`
- Assassin 1: <https://web.poecdn.com/public/news/2026-12-08/Assassin_Tree_Part1.png>
  - `b470d49bd3f36241d7f9040c72dd8012af5f6eed0ebea3bc9075b3e17ecf7606`
- Assassin 2: <https://web.poecdn.com/public/news/2026-12-08/Assassin_Tree_Part2.png>
  - `7b22258f24e05150b0abfd999acc21640a064350384382a7b195ab23d57d8a5f`
- Infiltrator 1: <https://web.poecdn.com/public/news/2026-12-08/Infiltrator_Part1.png>
  - `06a6de12839f8017888994b73e552aa3a2eae512d3ff0c07bda1b109ff5e5135`
- Infiltrator 2: <https://web.poecdn.com/public/news/2026-12-08/Infiltrator_Part2.png>
  - `7c32b2de17b435198b2411dd7d9079832c557780861acf56f114a8b34f70285b`

모든 원본은 3840×2160 PNG이다. 앱에는 원본 크기를 유지하고 `cwebp -q 88 -m 6 -sharp_yuv`로 변환한 WebP를 번들했다. 원본과 변환본의 툴팁 글자를 100% 크기에서 육안으로 대조했다.

## 데이터 범위와 빈칸

- `nodes` 효과는 이미지에 보이는 영문 툴팁을 한국어로 요약한 것이다. GGG와 카카오게임즈는 이 전직 노드의 공식 한국어 툴팁을 텍스트로 공개하지 않았다. `nameKo`만 한국어 패치 노트의 공식 표기다.
- 노드가 직접 부여하는 스킬의 수치는 공개 스크린샷 스킬 레벨에 따라 달라질 수 있다. 요약에 쓴 경우 `공개된 18레벨` 같이 레벨을 명시했다.
- 이미지의 소형 이동 노드와 능력치 노드는 `nodes`에 반복하지 않았다. `treeImages`가 트리 전체 배치와 모든 공개 툴팁을 보존한다.
- 공식 이미지는 소형 노드의 아이콘과 위치만 보여 주고 이름·수치 툴팁은 보여 주지 않는다. 확인할 수 없는 소형 노드 수치를 추정하지 않았다.
- 각 `nodes` 항목의 `sheet`는 해당 노드나 선택지가 보이는 `treeImages`의 1부터 시작하는 순서다.
- Master at Arms의 `Defensive Styles`는 세 선택지에 개별 이름이 표시되지 않아 하나의 노드 요약으로 남겼다.
- 원본 스크린샷 외의 출시 빌드, 데이터마이닝 정보, 커뮤니티 해석은 포함하지 않았다.
