## Design

Store shell-only read and write directories and the network policy in the existing settings store. The runtime reads them before each command. A write grant requires an eligible conversation preset. Reject writes overlapping protected or read-only paths. New grants must use local drives and direct paths so inspection avoids network shares and directory junctions. Default to offline isolation and allow egress when the user selects outbound mode. Check saved policy through the same sandbox launcher with a fixed local command.
