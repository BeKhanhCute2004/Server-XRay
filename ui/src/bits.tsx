/** What a person must not overlook about a server. */
export const Tags = ({ production, root, sudo, windows }: { production?: boolean; root?: boolean; sudo?: boolean; windows?: boolean }) => <>{production && <em className="tag prod">production</em>}{root && <em className="tag">{windows ? 'quyền quản trị' : 'quyền root'}</em>}{sudo && <em className="tag">sudo</em>}</>;
