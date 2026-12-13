// @title First light
// @by 128.computer
// @genre House
// @bpm 128
// @key A minor
// @bars 8
// @uses room-takes
// @section 1 Entrance
// @section 4 Breath
// @section 5 Return
setcpm(128/4)

// Kick
const pulse = s("step*4").bank("room_takes").gain(.57)
kick: arrange([3, pulse], [1, silence], [4, pulse])

// Bass
bass: note("~ a1 ~ <e2 g2>").s("triangle").decay(.16).sustain(.08).release(.06).gain(.34)

// Piano
keys: note("<[~ e4 a4 ~ ~ c5 ~ ~] [~ e4 ~ ~ ~ b4 a4 ~]>").s("upright").bank("room_takes").gain(.33).room(.12)

// Closed hat
hats: arrange([4, silence], [4, s("~ foot ~ foot:1 ~ foot ~ foot:2").bank("room_takes").gain(.26)])
