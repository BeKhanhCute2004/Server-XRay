import { Component, type ReactNode } from 'react';

type P = { children: ReactNode; /** Something else to draw means another try */ on?: unknown; /** What to offer beside "Thử lại" */ more?: ReactNode; /** Around the whole page */ whole?: boolean };
const say = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));
const reload = <button onClick={() => location.reload()}>Tải lại giao diện</button>;

type S = { text: string | null; slip: string | null; on: unknown };

/** Says so when a part of the page cannot be drawn. Without it React would take the whole page away and leave an empty window. */
export class Guard extends Component<P, S> {
  state: S = { text: null, slip: null, on: this.props.on };
  static getDerivedStateFromError(e: unknown) { return { text: say(e) }; }
  static getDerivedStateFromProps(p: P, s: S) { return p.on === s.on ? null : { on: p.on, text: null }; }
  // A button that breaks takes nothing away, it just seems to do nothing.
  slipped = (e: ErrorEvent | PromiseRejectionEvent) => { if (!('message' in e && /ResizeObserver/.test(e.message))) this.setState({ slip: say('reason' in e ? e.reason : e.error ?? e.message) }); };
  componentDidMount() { if (this.props.whole) for (const k of ['error', 'unhandledrejection'] as const) addEventListener(k, this.slipped); }
  componentWillUnmount() { for (const k of ['error', 'unhandledrejection'] as const) removeEventListener(k, this.slipped); }
  render() {
    const { text, slip } = this.state, { children, more, whole } = this.props;
    if (text === null) return <>{children}{slip && <p className="toast bad slip" role="alert">Giao diện vừa vấp lỗi, thao tác đó có thể chưa xong. {slip} {reload}<button onClick={() => this.setState({ slip: null })}>Đóng</button></p>}</>;
    if (whole) return (
      <div className="splash"><h1>server-xray</h1>
        <div className="note crit" role="alert">Giao diện vấp lỗi nên phải dừng lại. Kết nối SSH và các terminal vẫn còn nguyên, tải lại là thấy.<pre className="oops">{text}</pre></div>
        <div className="btns">{reload}<button onClick={() => { sessionStorage.removeItem('xray-session'); location.reload(); }}>Về màn hình đầu</button></div></div>
    );
    return <div className="broken"><div className="note crit" role="alert">Phần này vấp lỗi nên không hiện được, các phần khác vẫn dùng bình thường.<pre className="oops">{text}</pre>
      <div className="btns"><button onClick={() => this.setState({ text: null })}>Thử lại</button>{more}</div></div></div>;
  }
}
