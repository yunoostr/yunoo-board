import type { AppOwnAppField, EnvironmentId } from "@yunoo/contracts";
import * as Redacted from "effect/Redacted";
import { T, useGT, Var } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import { appEnvironment } from "~/state/apps";
import { useEnvironmentQuery } from "~/state/query";
import { SecretInput } from "../../settings/SecretInput";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Spinner } from "../../ui/spinner";
import type { AppCodes } from "./appEntryPoints";
import { DEVELOPER_PORTALS } from "./knownApps";

const LINK =
  "cursor-pointer underline decoration-border underline-offset-4 hover:decoration-foreground";

function PortalLink(props: { readonly href: string; readonly children: ReactNode }) {
  return (
    <a href={props.href} target="_blank" rel="noreferrer" className={cn(LINK, "whitespace-nowrap")}>
      {props.children}
      <ArrowUpRightIcon aria-hidden className="ms-1 inline size-3.5 text-muted-foreground" />
    </a>
  );
}

function Step(props: { readonly number: number; readonly children: ReactNode }) {
  return (
    <li className="flex gap-3 text-sm leading-relaxed">
      <span
        aria-hidden
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs"
      >
        {props.number}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-3">{props.children}</div>
    </li>
  );
}

/** The return address, shown whole as well: it has to match the provider's to the letter. */
function ReturnAddress(props: { readonly url: string }) {
  const [failed, setFailed] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    onCopy: () => setFailed(false),
    onError: () => setFailed(true),
  });
  return (
    <span className="flex flex-col items-start gap-1.5">
      <code className="rounded-md bg-muted px-2 py-1 text-xs break-all select-all">
        {props.url}
      </code>
      <button type="button" className={LINK} onClick={() => copyToClipboard(props.url, undefined)}>
        {isCopied ? <T>Address copied</T> : <T>Copy the address</T>}
      </button>
      {failed ? (
        <span role="alert" className="text-xs text-destructive-foreground">
          <T>The address could not be copied. Select it and copy it yourself.</T>
        </span>
      ) : null}
    </span>
  );
}

function Guide(props: { readonly slug: string; readonly name: string; readonly url: string }) {
  const { name, slug } = props;
  const portal = DEVELOPER_PORTALS.get(slug);
  return (
    <>
      <Step number={1}>
        {portal === undefined ? (
          <span>
            <T>
              Create an app on <Var>{name}</Var>’s site, in the part for developers.
            </T>{" "}
            <PortalLink href={`https://composio.dev/toolkits/${encodeURIComponent(slug)}`}>
              <T>Composio’s guide</T>
            </PortalLink>
          </span>
        ) : (
          <span>
            <T>
              Create an app on <Var>{name}</Var>’s developer portal.
            </T>{" "}
            <PortalLink href={portal}>
              <T>Open the portal</T>
            </PortalLink>
          </span>
        )}
      </Step>
      <Step number={2}>
        {slug === "twitter" ? (
          <T>
            In its sign-in settings, choose “Read and write” and the “Web App” type, then add
            Composio’s return address:
          </T>
        ) : (
          <T>In its settings, add Composio’s return address:</T>
        )}
        <ReturnAddress url={props.url} />
      </Step>
    </>
  );
}

/** The provider's own words, the same on its site in every language. */
const labelOf = (field: AppOwnAppField) =>
  field.name === "client_id"
    ? "Client ID"
    : field.name === "client_secret"
      ? "Client secret"
      : field.label;

/** Two boxes holding the same thing: the second was not copied. */
const repeated = (fields: ReadonlyArray<AppOwnAppField>, values: Record<string, string>) =>
  fields.find((field, index) => {
    const value = values[field.name]?.trim() ?? "";
    return (
      value !== "" && fields.slice(0, index).some((each) => values[each.name]?.trim() === value)
    );
  });

/** Sets up the person's own app at a provider that asks for one, then connects through it. */
export function OwnAppDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly app: { readonly slug: string; readonly name: string };
  /** The person came to change the codes given before. */
  readonly changing: boolean;
  /**
   * To call in the click itself. Answers with what to say when the sign-in did not start, or null.
   * Without codes, those Composio has are used.
   */
  readonly connect: (codes: AppCodes | undefined) => Promise<string | null>;
  /** Says it elsewhere: the dialog was closed meanwhile. */
  readonly onLateFailure: (text: string) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const { environmentId, onClose } = props;
  const { name, slug } = props.app;
  const needs = useEnvironmentQuery(appEnvironment.ownApp({ environmentId, input: { app: slug } }));
  const [changing, setChanging] = useState(props.changing);
  const [values, setValues] = useState<Record<string, string>>({});
  const [connecting, setConnecting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const closed = useRef(false);
  const { data } = needs;
  const fields = data?.fields ?? [];
  // What was read before a change stays on screen while it is read again.
  const useGiven = data?.ready === true && !changing;
  const same = repeated(fields, values);
  const complete = fields.every((field) => (values[field.name] ?? "").trim() !== "");
  const close = () => {
    closed.current = true;
    onClose();
  };
  const submit = async () => {
    if (connecting || data === null || (!useGiven && (!complete || same !== undefined))) return;
    setConnecting(true);
    setProblem(null);
    const failure = await props.connect(
      useGiven
        ? undefined
        : Object.fromEntries(
            fields.map((field) => [field.name, Redacted.make((values[field.name] ?? "").trim())]),
          ),
    );
    if (closed.current) {
      if (failure !== null) props.onLateFailure(failure);
      return;
    }
    if (failure === null) {
      close();
      return;
    }
    setConnecting(false);
    setProblem(failure);
    // The codes may be at Composio although the sign-in did not start, or no longer be there.
    needs.refresh();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="max-w-lg">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>
                Your <Var>{name}</Var> app
              </T>
            </DialogTitle>
            <DialogDescription>
              {useGiven ? (
                <T>
                  Composio still has the codes of your <Var>{name}</Var> app: you do not have to
                  paste them again.
                </T>
              ) : (
                <T>
                  <Var>{name}</Var> wants to know who asks for access: create an app in your name,
                  then paste its codes.
                </T>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-5">
              {data === null ? (
                needs.error === null ? (
                  <p
                    role="status"
                    className="flex items-center gap-2.5 text-sm text-muted-foreground"
                  >
                    <Spinner aria-hidden role={undefined} size="md" />
                    <T>
                      Reading what <Var>{name}</Var> asks for
                    </T>
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                    <T>
                      What <Var>{name}</Var> asks for could not be read.
                    </T>
                    <Button size="sm" variant="outline" onClick={needs.refresh}>
                      <T>Try again</T>
                    </Button>
                  </div>
                )
              ) : useGiven ? (
                <button
                  type="button"
                  className={cn(LINK, "w-fit text-sm")}
                  onClick={() => setChanging(true)}
                >
                  <T>Paste other codes</T>
                </button>
              ) : (
                <ol className="flex flex-col gap-5">
                  <Guide slug={slug} name={name} url={data.callbackUrl} />
                  <Step number={3}>
                    <T>Copy its codes here.</T>
                    {fields.map((field, index) => {
                      const label = labelOf(field);
                      const isSame = same?.name === field.name;
                      const inputId = `${id}-${field.name}`;
                      return (
                        <div key={field.name} className="flex flex-col gap-1.5">
                          <label htmlFor={inputId} className="font-medium">
                            {label}
                          </label>
                          <SecretInput
                            id={inputId}
                            autoFocus={props.changing && index === 0}
                            size="lg"
                            value={values[field.name] ?? ""}
                            disabled={connecting}
                            placeholder={gt`Paste the ${{ label }}`}
                            aria-invalid={isSame}
                            aria-describedby={isSame ? `${inputId}-same` : undefined}
                            onChange={(event) => {
                              const { value } = event.target;
                              setValues((all) => ({ ...all, [field.name]: value }));
                              setProblem(null);
                            }}
                          />
                          {isSame ? (
                            <p
                              id={`${inputId}-same`}
                              role="alert"
                              className="text-xs text-destructive-foreground"
                            >
                              {gt`This is the same code twice. Copy the ${{ label }} again.`}
                            </p>
                          ) : null}
                        </div>
                      );
                    })}
                    <p className="text-xs text-muted-foreground">
                      <T>
                        Composio keeps these codes to connect your account. Yunoo does not keep
                        them, and no bot sees them.
                      </T>
                    </p>
                  </Step>
                </ol>
              )}
              {problem === null ? null : (
                <p role="alert" className="text-sm text-destructive-foreground">
                  {problem}
                </p>
              )}
            </div>
          </DialogPanel>
          <DialogFooter variant="bare">
            <DialogClose render={<Button type="button" variant="ghost" />}>
              <T>Cancel</T>
            </DialogClose>
            <Button
              type="submit"
              disabled={
                connecting || data === null || (!useGiven && (!complete || same !== undefined))
              }
            >
              <T>
                Connect <Var>{name}</Var>
              </T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
