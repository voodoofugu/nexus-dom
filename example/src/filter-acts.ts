import { createActs } from "nexus-dom";

export type IssueStatus = "backlog" | "active" | "done";
export type IssueFilter = "all" | IssueStatus;

type FilterState = { query: string; filter: IssueFilter };
type FilterRefs = { search: HTMLInputElement | null };
type FilterActs = {
  setQuery(query: string): void;
  clearQuery(): void;
  setFilter(filter: IssueFilter): void;
  focusSearch(): void;
};

export const queryActs = createActs<FilterState, FilterActs, FilterRefs>(({ set }) => ({
  setQuery(query) {
    set({ query });
  },
  clearQuery() {
    this.setQuery("");
    this.focusSearch();
  },
  setFilter(filter) {
    set({ filter });
  },
}));

export const searchActs = createActs<FilterState, FilterActs, FilterRefs>(({ refs }) => ({
  focusSearch() {
    refs.search.current?.focus();
  },
}));
