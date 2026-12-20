const bound = new WeakSet();

/** Search is a local presentation control; no Actor fields are read or written. */
export function bindDividedAuxFilters(html) {
    const root=html?.[0] ?? html;
    if (!root?.addEventListener || bound.has(root)) return;
    bound.add(root);
    root.addEventListener("input",event=>{
        const input=event.target.closest("[data-divided-filter]");
        const scope=input?.closest(".scrpg-divided-assignment");
        if (!scope) return;
        const query=input.value.trim().toLocaleLowerCase();
        let visible=0;
        for (const row of scope.querySelectorAll("[data-divided-filter-row]")) {
            row.hidden=!row.dataset.dividedFilterRow.toLocaleLowerCase().includes(query);
            if (!row.hidden) visible++;
        }
        const empty=scope.querySelector("[data-divided-filter-empty]");
        if (empty) empty.hidden=visible>0;
    });
}
