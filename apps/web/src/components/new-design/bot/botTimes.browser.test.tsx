import {
  DEFAULT_CLIENT_SETTINGS,
  type ScheduledTask,
  type ScheduledTaskSchedule,
} from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { render } from "../../../../test/render";
import { useScheduleText } from "./botTimes";

const DEVICE_ZONE = new Intl.DateTimeFormat().resolvedOptions().timeZone;
const OTHER_ZONE = DEVICE_ZONE === "Asia/Tokyo" ? "Asia/Dubai" : "Asia/Tokyo";
const OTHER_NAME = OTHER_ZONE === "Asia/Tokyo" ? "GMT+9" : "GMT+4";

const at = (timeOfDay: string, weekdays: number[]): ScheduledTaskSchedule => ({
  type: "fixed_time",
  timeOfDay,
  weekdays,
});

function When(props: { readonly schedule: ScheduledTaskSchedule; readonly timeZone: string }) {
  const text = useScheduleText(props.timeZone);
  return (
    <p>
      {text({ schedule: props.schedule, nextRunAt: "2027-01-04T09:00:00.000Z" } as ScheduledTask)}
    </p>
  );
}

it("writes a schedule as one says it, and names its zone only when it is another one", async () => {
  const previous = getClientSettings();
  using _settings = { [Symbol.dispose]: () => __setClientSettingsForTests(previous) };
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, timestampFormat: "24-hour" });
  await using screen = await render(<When schedule={at("09:00", [1])} timeZone={DEVICE_ZONE} />, {
    locale: "fr",
  });
  const text = screen.getByRole("paragraph");
  await expect.element(text).toMatchTextContent(/^Lundi à 9\sh$/);
  await screen.rerender(<When schedule={at("9:30", [1, 3])} timeZone={DEVICE_ZONE} />);
  await expect.element(text).toMatchTextContent(/^Lun\., mer\. à 9:30$/);
  await screen.rerender(<When schedule={at("09:00", [1])} timeZone={OTHER_ZONE} />);
  await expect
    .element(text)
    .toMatchTextContent(new RegExp(`^Lundi à 9\\sh ${OTHER_NAME.replace("+", "\\+")}$`));
});
