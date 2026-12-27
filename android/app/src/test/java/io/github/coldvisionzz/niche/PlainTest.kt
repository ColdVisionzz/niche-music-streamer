package io.github.coldvisionzz.niche

import org.junit.Assert.assertEquals
import org.junit.Test

class PlainTest {
    @Test fun `an address becomes the origins to try`() {
        assertEquals(listOf("https://music.example.com"), Server.candidates(" Music.Example.com/ "))
        assertEquals(listOf("https://music.example.com"), Server.candidates("https://music.example.com:443/#/album/1"))
        assertEquals(listOf("http://music.example.com:8080"), Server.candidates("http://music.example.com:8080"))
        assertEquals(emptyList<String>(), Server.candidates("ftp://music.example.com"))
        assertEquals(emptyList<String>(), Server.candidates("not an address"))
    }

    @Test fun `only an address at home is tried without https`() {
        assertEquals(listOf("https://192.168.1.5:8080", "http://192.168.1.5:8080"), Server.candidates("192.168.1.5:8080"))
        assertEquals(listOf("https://nas", "http://nas"), Server.candidates("nas"))
        assertEquals(listOf("https://8.8.8.8"), Server.candidates("8.8.8.8"))
        assertEquals(true, Server.atHome("music.local"))
        assertEquals(false, Server.atHome("172.32.0.1"))
    }

    @Test fun `a newer version, number by number`() {
        assertEquals(true, Updates.isNewer("0.1.2", "0.1.0"))
        assertEquals(true, Updates.isNewer("0.10.0", "0.9.9"))
        assertEquals(true, Updates.isNewer("1.0.0", "0.99.99"))
        assertEquals(false, Updates.isNewer("0.1.0", "0.1.0"))
        assertEquals(false, Updates.isNewer("0.1.9", "0.2.0"))
        for (odd in listOf("", "1.0", "1.0.0.0", "v1.0.0", "1.0.0-beta", "1.0.0\n", " 1.0.0", "1.0.0/../../x", "١.٠.٠", "99999999999.0.0")) assertEquals(odd, false, Updates.isNewer(odd, "0.1.0"))
    }

    @Test fun `where its APK is`() {
        assertEquals("https://github.com/ColdVisionzz/niche-music-streamer/releases/download/v0.1.2/niche-0.1.2.apk", Updates.apk("0.1.2"))
    }

    @Test fun `ranges of a kept song`() {
        assertEquals(null, Local.rangeOf(null, 100))
        assertEquals(0L..99L, Local.rangeOf("bytes=0-", 100))
        assertEquals(10L..19L, Local.rangeOf("bytes=10-19", 100))
        assertEquals(90L..99L, Local.rangeOf("bytes=90-500", 100))
        assertEquals(true, Local.rangeOf("bytes=100-", 100)!!.isEmpty())
        assertEquals(null, Local.rangeOf("bytes=0-1,5-6", 100))
    }
}
