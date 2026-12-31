/** The few signs that are quicker to recognise than a word. One grid, one stroke. */
const D = {
  plus: 'M8 3v10M3 8h10',
  map: 'M4 5.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5ZM12 9.75a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5ZM4 14a1.75 1.75 0 1 0 0-3.5A1.75 1.75 0 0 0 4 14ZM5.6 4.5l4.8 2.7M5.6 11.5l4.8-2.7',
  pair: 'M2.5 3h4.25v10H2.5zM9.25 3h4.25v10H9.25z',
  search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM10.3 10.3 13.5 13.5',
  dots: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  rail: 'M2.5 3h11v10h-11zM6.5 3v10',
  close: 'm4 4 8 8M12 4l-8 8',
  down: 'm4.5 6.5 3.5 3.5 3.5-3.5',
  back: 'M9.5 3.5 5 8l4.5 4.5',
  pull: 'M8 2.5v7.5M4.8 7 8 10.2 11.2 7M3 13.5h10',
  push: 'M8 10.5V3M4.8 6 8 2.8 11.2 6M3 13.5h10',
  gate: 'M2 8h4.5M9.5 8H14M6.5 5v6M9.5 5v6',
  swap: 'M2.5 5.5h10M9.5 2.5l3 3-3 3M13.5 10.5h-10M6.5 7.5l-3 3 3 3',
};
export const Icon = ({ is }: { is: keyof typeof D }) => <svg className={`icon i-${is}`} viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={is === 'dots' ? 2.4 : 1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={D[is]} /></svg>;
