# Let an online service start an automation

An automation can start **When a service calls it**: you give an address to the service, and each call starts a run. By default only your devices can call that address. An online service such as Stripe or GitHub has to reach it from the Internet, so you open it, one address at a time.

[Automations](./automations.md) are in the column of icons at the far left.

## Open an address

1. Select **When a service calls it** in the automation. Under **Who can call it**, choose **Open to the Internet**.
2. Read what becomes public, then confirm.
3. Turn the automation on. Once the address can be reached, the panel says **Open to the Internet**, and **Copy** gives the address for your service. The first time, it can take ten minutes before online services find it.

To get that address before the automation is on, choose **Wait for a call** in the same panel: the address is open for as long as it waits.

Yunoo opens the address with Tailscale 1.102 or later, on the machine Yunoo runs on. If something is missing there, the panel says what and how to fix it.

## What becomes public

- Only this address. The rest of Yunoo stays private.
- The name of the machine: it is in the address, and in public lists of certificates.
- The address holds a secret. Whoever learns it can call it, so give it only to your service. **Change the address**, in the advanced options, makes the old one stop at once.

## Signed calls

Turn on **Check the signature of calls** when your service signs them. A call that is not signed with your key starts nothing. If your service cannot sign, Yunoo asks you to accept calls without a signature, for this automation only.

If you apply a version that no longer checks signatures, or no longer starts on a call, the address closes. Yunoo tells you before, and writes it in the history. The same goes for calls that were still waiting to start it: they are dropped for good, and Yunoo tells you how many before you apply.

## When it is closed

- **You close it** with **Close to the Internet**. Your devices can still call it.
- **You turn the automation off.** The address answers as if it did not exist until you turn it on again.
- **The machine sleeps or is off.** It receives nothing, on Mac, Windows and Linux alike. For calls at any time, run Yunoo on a machine that stays on, such as a [VPS](./vps.md).
- **Yunoo's data was copied, moved or restored.** Addresses that were not opened there are closed, and the history says so. Open them again if you need them.

If the connection drops while you open or close an address, the panel says that it may be open to the Internet. It looks again by itself once the connection is back, or when you choose **Check again**. While the machine is out of reach, the panel does not say whether the address is open.

Only a device that may manage access to Yunoo can open or close an address. An organization can forbid it with a [managed policy](./managed-policy.md).
