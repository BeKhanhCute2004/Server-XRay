/** What a person must not overlook about a server. */
export const Tags = ({ production, root, sudo }: { production?: boolean; root?: boolean; sudo?: boolean }) => <>{production && <em className="tag prod">production</em>}{root && <em className="tag">quyền root</em>}{sudo && <em className="tag">sudo</em>}</>;
