declare module "semver" {
  interface Options { includePrerelease?: boolean; loose?: boolean }
  const semver: {
    valid(version: string, options?: Options): string | null;
    compare(a: string, b: string, options?: Options): -1 | 0 | 1;
  };
  export default semver;
}
