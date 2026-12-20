/** The welcome screen takes the place of the tabs once the saved environments are read and none exists. */
export function showsWelcome(connectionsReady: boolean, environmentCount: number) {
  return connectionsReady && environmentCount === 0;
}
