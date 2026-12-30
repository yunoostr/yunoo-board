import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import { type AtelierApp, searchApps } from "@yunoo/client-runtime/atelier/apps";
import {
  type AtelierServer,
  searchServers,
  serverHolders,
  serverIsLost,
  serverState,
} from "@yunoo/client-runtime/atelier/servers";
import {
  filterSkills,
  givenToNone,
  mostUsed,
  NO_FILTER,
  sortedByName,
} from "@yunoo/client-runtime/atelier/skills";
import type { Bot, EnvironmentId, SkillLibraryEntry } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useDeferredValue, useRef, useState } from "react";
import { type TextInputInstance, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SearchField } from "../../components/ui/SearchField";
import { botEnvironmentsAtom } from "../../state/bot-directory";
import { botEnvironment } from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { useConnectionsReady } from "../../state/workspace";
import { ND } from "../metrics";
import { NdEmptyState } from "../NdEmptyState";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdText } from "../NdText";
import { RowFormSurface } from "../rows/RowFormSurface";
import { AppLogo } from "./AppLogo";
import { AppsNotices } from "./AppsNotices";
import { useConnectionText } from "./appTexts";
import { ServerTile, SkillTile } from "./AtelierMarks";
import { BotFaces, Note, PagedRows, SmallButton } from "./AtelierParts";
import { useServerStateText } from "./serverTexts";
import { useSkillNote } from "./skillTexts";
import {
  type AtelierAppsView,
  useAppsShown,
  useAtelierApps,
  useAtelierServers,
  useMachineBots,
} from "./useAtelier";

/** The best known apps shown first; "Show more" goes through the rest of the catalog. */
const FIRST_APPS = 12;

interface RowContext {
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<Bot>;
}

function RowText(props: { readonly children: string; readonly isWarning?: boolean }) {
  return props.children === "" ? null : (
    <NdText
      size="secondary"
      numberOfLines={2}
      className={props.isWarning ? "mt-px text-nd-attention" : "mt-px text-nd-muted"}
    >
      {props.children}
    </NdText>
  );
}

function AppRow(props: RowContext & { readonly app: AtelierApp; readonly logos: string | null }) {
  const gt = useGT();
  const navigation = useNavigation();
  const connectionText = useConnectionText();
  const { app, bots, environmentId, logos } = props;
  const { connection } = app;
  const wrong = connectionText(app);
  const holders =
    connection === null || connection.bots === "all"
      ? []
      : bots.filter(({ id }) => connection.bots.includes(id));
  return (
    <NdRow
      leading={<AppLogo app={app} logos={logos} size={ND.rowFace} />}
      title={app.name}
      subtitle={<RowText isWarning={wrong !== null}>{wrong ?? app.description}</RowText>}
      trailing={
        connection === null ? undefined : connection.bots === "all" ? (
          gt`All bots`
        ) : (
          <BotFaces environmentId={environmentId} bots={holders} />
        )
      }
      tall
      onPress={() => navigation.navigate("AtelierApp", { environmentId, slug: app.slug })}
    />
  );
}

function ServerRow(props: RowContext & { readonly server: AtelierServer }) {
  const gt = useGT();
  const navigation = useNavigation();
  const stateText = useServerStateText();
  const { bots, environmentId, server } = props;
  const holders = serverHolders(server.config.access, bots);
  const state = serverState(server, false);
  const isLost = serverIsLost(server);
  return (
    <NdRow
      leading={<ServerTile server={server} size={ND.rowFace} />}
      title={server.label}
      subtitle={
        <RowText isWarning={isLost}>
          {isLost || state === "off"
            ? stateText(state)
            : gt({ context: "a server" })`Added by hand`}
        </RowText>
      }
      trailing={
        holders.everyone ? (
          gt`All bots`
        ) : (
          <BotFaces environmentId={environmentId} bots={holders.bots} />
        )
      }
      tall
      onPress={() => navigation.navigate("AtelierServer", { environmentId, name: server.name })}
    />
  );
}

function SkillRow(props: RowContext & { readonly skill: SkillLibraryEntry }) {
  const navigation = useNavigation();
  const { bots, environmentId, skill } = props;
  const note = useSkillNote()(skill);
  return (
    <NdRow
      leading={
        <SkillTile environmentId={environmentId} skill={skill} bots={bots} size={ND.rowFace} />
      }
      title={skill.name}
      subtitle={
        <RowText>
          {[note, skill.description].filter((text) => text !== null && text !== "").join(" · ")}
        </RowText>
      }
      trailing={
        <BotFaces
          environmentId={environmentId}
          bots={bots.filter(({ id }) => skill.botIds.includes(id))}
        />
      }
      tall
      onPress={() => navigation.navigate("AtelierSkill", { environmentId, name: skill.name })}
    />
  );
}

/** What the machine has, then what it could have; a search looks through all of it. */
function Lists(
  props: RowContext & {
    readonly search: string;
    readonly apps: AtelierAppsView;
    readonly appsShown: boolean;
    readonly servers: ReturnType<typeof useAtelierServers>;
    readonly skills: ReadonlyArray<SkillLibraryEntry> | null;
    readonly skillsError: string | null;
    readonly onRetrySkills: () => void;
    /** Null for whoever may not add a skill. */
    readonly onAdd: (() => void) | null;
  },
) {
  const gt = useGT();
  const { apps, appsShown, bots, environmentId, onAdd, search } = props;
  const context = { environmentId, bots };
  const isSearching = search.trim() !== "";
  const library = filterSkills(props.skills ?? [], NO_FILTER, search);
  const own = searchApps(apps.own, search);
  const others = searchApps(apps.others, search);
  const servers = isSearching
    ? searchServers(props.servers.servers, search.trim())
    : props.servers.servers;
  const used = isSearching ? sortedByName(library) : mostUsed(library);
  const unused = isSearching ? [] : givenToNone(library);
  const isReading =
    (props.skills === null && props.skillsError === null) ||
    (appsShown && (!apps.ownLoaded || apps.catalogLoading));
  const mine = own.length + servers.length + used.length;
  const isEmpty = mine + others.length + unused.length === 0;
  const skillRow = (skill: SkillLibraryEntry) => (
    <SkillRow key={skill.name} skill={skill} {...context} />
  );
  // The person's apps are above all the rest: shown late, they would push it.
  if (appsShown && !apps.ownLoaded) return <Note>{gt`Reading your apps…`}</Note>;
  return (
    <>
      {appsShown ? <AppsNotices environmentId={environmentId} view={apps} /> : null}
      {props.skillsError === null ? null : (
        <Note
          tone="warning"
          action={<SmallButton label={gt`Try again`} onPress={props.onRetrySkills} />}
        >
          {props.skillsError}
        </Note>
      )}
      {mine === 0 ? null : (
        <>
          <NdSectionTitle first>{gt`In your Atelier`}</NdSectionTitle>
          {own.map((app) => (
            <AppRow key={app.slug} app={app} logos={apps.logos} {...context} />
          ))}
          {servers.map((server) => (
            <ServerRow key={server.name} server={server} {...context} />
          ))}
          <PagedRows key={`used ${search}`} items={used}>
            {skillRow}
          </PagedRows>
        </>
      )}
      {unused.length === 0 ? null : (
        <>
          <NdSectionTitle>{gt`Given to no bot`}</NdSectionTitle>
          <PagedRows items={unused}>{skillRow}</PagedRows>
        </>
      )}
      {others.length === 0 ? null : (
        <>
          <NdSectionTitle>{gt`To discover`}</NdSectionTitle>
          <PagedRows key={`others ${search}`} items={others} first={FIRST_APPS}>
            {(app) => <AppRow key={app.slug} app={app} logos={apps.logos} {...context} />}
          </PagedRows>
        </>
      )}
      {isReading ? (
        <Note>{props.skills === null ? gt`Reading the skills…` : gt`Reading the catalog…`}</Note>
      ) : isEmpty && props.skillsError === null ? (
        <View style={{ paddingVertical: 48 }}>
          <NdEmptyState
            {...(onAdd === null
              ? {}
              : { action: { label: gt`Install a skill from GitHub`, onPress: onAdd } })}
          >
            {isSearching
              ? gt`Nothing here is called “${{ search: search.trim() }}”.`
              : gt`Your Atelier is empty: it holds the skills and the apps of your bots.`}
          </NdEmptyState>
        </View>
      ) : null}
      {props.servers.loaded && !props.servers.known ? (
        <Note>{gt`Yunoo is too old on this computer to show its servers here. They are in its settings.`}</Note>
      ) : null}
    </>
  );
}

function MachineAtelier(props: {
  readonly environmentId: EnvironmentId;
  readonly isAway: boolean;
  readonly label: string;
  readonly onAdd: (() => void) | null;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const input = useRef<TextInputInstance>(null);
  const [typed, setTyped] = useState("");
  // The catalog holds thousands of apps: typing stays ahead of the search.
  const search = useDeferredValue(typed);
  const { environmentId, onAdd } = props;
  const appsShown = useAppsShown(environmentId);
  const apps = useAtelierApps(appsShown ? environmentId : null);
  const servers = useAtelierServers(environmentId);
  const { bots } = useMachineBots(environmentId);
  const library = useEnvironmentQuery(botEnvironment.skillLibrary({ environmentId, input: {} }));
  const [isPulled, setIsPulled] = useState(false);
  // The wheel stays only for as long as what the pull asked for.
  if (isPulled && !library.isPending) setIsPulled(false);
  const placeholder = appsShown ? gt`Search an app or a skill` : gt`Search a skill`;
  return (
    <ScreenScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      refreshControl={
        <RefreshControl
          refreshing={isPulled}
          onRefresh={() => {
            setIsPulled(true);
            library.refresh();
            servers.refresh();
            if (appsShown) apps.refresh();
          }}
        />
      }
    >
      <View
        className="flex-row"
        style={{ paddingHorizontal: ND.bubbleGutter, paddingTop: 4, paddingBottom: 8 }}
      >
        <SearchField
          inputRef={input}
          autoFocus={false}
          accessibilityLabel={placeholder}
          clearAccessibilityLabel={gt`Clear search`}
          placeholder={placeholder}
          value={typed}
          onChangeText={setTyped}
        />
      </View>
      {props.isAway ? (
        <Note>{gt`${{ machine: props.label }} is offline. Its items may be out of date.`}</Note>
      ) : null}
      <Lists
        environmentId={environmentId}
        bots={bots}
        search={search}
        apps={apps}
        appsShown={appsShown}
        servers={servers}
        skills={library.data}
        skillsError={library.data === null && !library.isPending ? library.error : null}
        onRetrySkills={library.refresh}
        onAdd={onAdd}
      />
    </ScreenScrollView>
  );
}

export type AtelierParams = { readonly environmentId?: EnvironmentId } | undefined;

/** What the bots of one machine can use: its apps, its servers and its skills. */
export function AtelierPage(props: StaticScreenProps<AtelierParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const machines = useAtomValue(botEnvironmentsAtom);
  const isReady = useConnectionsReady();
  const [chosen, setChosen] = useState(props.route.params?.environmentId ?? null);
  const machine =
    machines.find(({ environmentId }) => environmentId === chosen) ??
    machines.find(({ offline }) => !offline) ??
    machines[0];
  return (
    <RowFormSurface>
      <View className="flex-1 bg-nd-canvas">
        {machine === undefined ? (
          <>
            <AppBar title={gt`Atelier`} onBack={() => navigation.goBack()} />
            {isReady ? <NdEmptyState>{gt`No computer is connected.`}</NdEmptyState> : null}
          </>
        ) : (
          <OpenedMachine
            key={machine.environmentId}
            environmentId={machine.environmentId}
            label={machine.label}
            isAway={machine.away}
            menus={
              machines.length < 2
                ? []
                : [
                    {
                      title: gt`Computer`,
                      icon: "desktopcomputer",
                      items: machines.map(({ environmentId, label }) => ({
                        id: environmentId,
                        title: label,
                        selected: environmentId === machine.environmentId,
                        onPress: () => setChosen(environmentId),
                      })),
                    },
                  ]
            }
          />
        )}
      </View>
    </RowFormSurface>
  );
}

function OpenedMachine(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly isAway: boolean;
  readonly menus: NonNullable<Parameters<typeof AppBar>[0]["menus"]>;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, isAway, menus } = props;
  const mayInstall = useAtomValue(botEnvironment.githubInstall.permissionAtom(environmentId));
  const add =
    mayInstall && !isAway ? () => navigation.navigate("AtelierGithub", { environmentId }) : null;
  return (
    <>
      <AppBar
        title={gt`Atelier`}
        onBack={() => navigation.goBack()}
        menus={menus}
        {...(menus.length === 0 ? {} : { subtitle: props.label })}
        actions={
          add === null
            ? []
            : [
                {
                  accessibilityLabel: gt`Install a skill from GitHub`,
                  icon: "plus",
                  onPress: add,
                },
              ]
        }
      />
      <MachineAtelier
        environmentId={environmentId}
        label={props.label}
        isAway={isAway}
        onAdd={add}
      />
    </>
  );
}
