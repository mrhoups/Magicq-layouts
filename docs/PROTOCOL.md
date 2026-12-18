# MagicQ network protocols used

Sources: MagicQ manual (1.9.9.x), the chapters *Controlling MagicQ Using UDP/IP*, *ChamSys Remote Protocol Commands* and *Open Sound Control (OSC)* at https://docs.chamsys.co.uk/magicq/.

## ChamSys Remote Ethernet Protocol (CREP)

UDP, default port **6553** (configurable in Setup → View Settings → Network → Ethernet remote port).

With a header (MagicQ setting "ChamSys Rem rx"):

| Offset | Size | Field | Value |
|---|---|---|---|
| 0 | 4 | chamsys | `'CREP'` as a long32, stored little-endian, so the bytes on the wire are `P E R C` |
| 4 | 2 | version | 0 |
| 6 | 1 | seq_fwd | Incrementing sequence number |
| 7 | 1 | seq_bkwd | Last sequence number received from the other end |
| 8 | 2 | length | Length of the data only (little-endian here) |
| 10 | n | data | ASCII commands |

Without a header (MagicQ setting "ChamSys Rem (rx no header)"), the UDP payload is just the ASCII commands.

### Command syntax

Each command is a list of comma-separated numbers followed by a letter. Whitespace is ignored, and commands can be sent back to back (`1A2A1S2G3,4I`).

Programming commands end in `H`, and the first number is the command:

```
1,<start>[,<end>]H   select heads
2,<start>[,<end>]H   deselect heads
3H                   deselect all
4,<group>H           select group
5,<level>[,<time>]H  intensity of selected heads (0-100)
6,<attr>,<value>[,<time>]H  set attribute
9H                   clear programmer
10/11/12,<id>H       include position / colour / beam palette
30H / 31H / 32H      next head / previous head / all heads
40H                  locate
93,<id>H             load grid gridN.csv
```

## OSC

UDP only, and the receive port is set in MagicQ (8000 is typical). MagicQ Layouts sends one message, `/rpc ,s "<commands>"`, which MagicQ treats as remote ethernet commands. OSC needs a console (not MQ40/MQ40N) or MagicQ PC/Mac fully unlocked.

## Output grid CSV (`gridN.csv`)

Each row of the grid is one line of head numbers (or `head.element`), separated by commas. An empty field is an empty cell. Import it from Outputs → View Plan → View Grid → Grid Action → Import Grid.

## Vis-only head import

This is a CSV with `Head No`, `DMX`, `X Pos`, `Y Pos` and `Z Pos` columns, in metres. MagicQ matches each row on the DMX address, or on the head number if there is no address. Import it from Patch → View Chans → Import Heads → *Vis only*.
