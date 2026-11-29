import type { MotionGraph } from "./pet-motion-graph.js";
export default {
  "version": 1,
  "entry": "front",
  "expectedEdges": 9,
  "nodes": [
    {
      "id": "front",
      "keyframe": "keyframes/front.png",
      "keyframeSha256": "c377c07b15417101ac13084f0af837471d94b08f7f6587c9161aac96cea6cac0",
      "support": "standing",
      "facing": "front",
      "transient": false
    },
    {
      "id": "sit_front",
      "keyframe": "keyframes/sit_front.png",
      "keyframeSha256": "414051d74bb101c2301614fcef30786fb59692c9fa188a7049cab5e36b899521",
      "support": "seated",
      "facing": "front",
      "transient": false
    },
    {
      "id": "sleep_front",
      "keyframe": "keyframes/sleep_front.png",
      "keyframeSha256": "9ad3d369870478c50290ebd06772cde5a27db3f28a3b90b27ecd04f24d6e32ff",
      "support": "lying",
      "facing": "front",
      "transient": false
    },
    {
      "id": "paw_front",
      "keyframe": "keyframes/paw_front.png",
      "keyframeSha256": "d199f57e43d2018b8fd04cd31df9ba03c765ff1122374848a39086ddb4ff73d8",
      "support": "seated",
      "facing": "front",
      "transient": false
    }
  ],
  "edges": [
    {
      "id": "stand_idle",
      "from": "front",
      "to": "front",
      "video": "runtime/stand_idle.webm",
      "videoSha256": "6aa807ec33f4f0219c6d42f8287d1260da18d38420fc81f995f01f49d4eb0ef4",
      "frames": 73,
      "fps": 24,
      "semantic": "idle",
      "mode": "loop",
      "velocityPxPerSecond": 0,
      "interrupt": "boundary",
      "weight": 1,
      "approved": true
    },
    {
      "id": "sit_down",
      "from": "front",
      "to": "sit_front",
      "video": "runtime/sit_down.webm",
      "videoSha256": "3483df780379cbcde65dde694bea4ab9659cef817ed80907acc6ad2f988d0f33",
      "frames": 73,
      "fps": 24,
      "semantic": "transition",
      "mode": "once",
      "velocityPxPerSecond": 0,
      "interrupt": "boundary",
      "weight": 1,
      "approved": true
    },
    {
      "id": "stand_up",
      "from": "sit_front",
      "to": "front",
      "video": "runtime/stand_up.webm",
      "videoSha256": "2b76d620a5f7cd96f54a85e047ad7b9bbdcb4fe82bdf64dcbb7b99c2eb8d7237",
      "frames": 73,
      "fps": 24,
      "semantic": "transition",
      "mode": "once",
      "velocityPxPerSecond": 0,
      "interrupt": "boundary",
      "weight": 1,
      "approved": true
    },
    {
      "id": "sit_idle",
      "from": "sit_front",
      "to": "sit_front",
      "video": "runtime/sit_idle.webm",
      "videoSha256": "c48ad642d4c673d86c3868bc930e658b6356d7882f9a8cc529068b081e879aca",
      "frames": 73,
      "fps": 24,
      "semantic": "idle",
      "mode": "loop",
      "velocityPxPerSecond": 0,
      "interrupt": "boundary",
      "weight": 1,
      "approved": true
    },
    {
      "id": "lift_paw",
      "from": "sit_front",
      "to": "paw_front",
      "video": "runtime/lift_paw.webm",
      "videoSha256": "bfcc7a4c8cc25bf6ea37618d2a2bb67a58e5e4a9b801bb6ef6d441f0a0297fc6",
      "frames": 56,
      "fps": 24,
      "semantic": "greet",
      "mode": "once",
      "velocityPxPerSecond": 0,
      "interrupt": "boundary",
      "weight": 1,
      "approved": true
    },
    {
      "id": "lower_paw",
      "from": "paw_front",
      "to": "sit_front",
      "video": "runtime/lower_paw.webm",
      "videoSha256": "0ff3679f88c036dafdb83800168cd3130a50a7e8313788be95ff07c22f377bab",
      "frames": 56,
      "fps": 24,
      "semantic": "transition",
      "mode": "once",
      "velocityPxPerSecond": 0,
      "interrupt": "boundary",
      "weight": 1,
      "approved": true
    },
    {
      "id": "fall_asleep",
      "from": "sit_front",
      "to": "sleep_front",
      "video": "runtime/fall_asleep.webm",
      "videoSha256": "e51d993a401c6feea9e8d2cb2431bb65ba55fce24efa0155693bec3576307800",
      "frames": 107,
      "fps": 24,
      "semantic": "transition",
      "mode": "once",
      "velocityPxPerSecond": 0,
      "interrupt": "boundary",
      "weight": 1,
      "approved": true
    },
    {
      "id": "wake_up",
      "from": "sleep_front",
      "to": "sit_front",
      "video": "runtime/wake_up.webm",
      "videoSha256": "fcf3d2250b4e4756cf0d4d992c22a79f4f7b76aa5980cfb66ff362647b25eafc",
      "frames": 107,
      "fps": 24,
      "semantic": "transition",
      "mode": "once",
      "velocityPxPerSecond": 0,
      "interrupt": "boundary",
      "weight": 1,
      "approved": true
    },
    {
      "id": "sleep_idle",
      "from": "sleep_front",
      "to": "sleep_front",
      "video": "runtime/sleep_idle.webm",
      "videoSha256": "16408738478571955ad06a49cfde105a10f7a2f2c88f835120105f88167eb540",
      "frames": 73,
      "fps": 24,
      "semantic": "sleep",
      "mode": "loop",
      "velocityPxPerSecond": 0,
      "interrupt": "boundary",
      "weight": 1,
      "approved": true
    }
  ],
  "states": [
    {
      "action": "idle",
      "goal": "front",
      "semantic": "idle",
      "minDwellMs": 15000,
      "maxDwellMs": 30000,
      "minQuietMs": 0,
      "cooldownMs": 0,
      "weight": 5
    },
    {
      "action": "sit",
      "goal": "sit_front",
      "semantic": "idle",
      "minDwellMs": 15000,
      "maxDwellMs": 40000,
      "minQuietMs": 15000,
      "cooldownMs": 15000,
      "weight": 3
    },
    {
      "action": "sleep",
      "goal": "sleep_front",
      "semantic": "sleep",
      "minDwellMs": 90000,
      "maxDwellMs": 180000,
      "minQuietMs": 90000,
      "cooldownMs": 90000,
      "weight": 1
    }
  ]
} satisfies MotionGraph;
