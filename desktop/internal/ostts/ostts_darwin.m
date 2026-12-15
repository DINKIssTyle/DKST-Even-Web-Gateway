//go:build darwin

#import <AVFoundation/AVFoundation.h>
#import <Foundation/Foundation.h>
#include <stdlib.h>
#include <string.h>

static NSString *qualityString(AVSpeechSynthesisVoiceQuality q) {
    if (@available(macOS 13.0, *)) {
        if (q == AVSpeechSynthesisVoiceQualityPremium) {
            return @"premium";
        }
    }
    if (q == AVSpeechSynthesisVoiceQualityEnhanced) {
        return @"enhanced";
    }
    return @"default";
}

char *DKSTOSTTSListVoicesJSON(void) {
    @autoreleasepool {
        if (@available(macOS 13.0, *)) {
            [AVSpeechSynthesisProviderVoice updateSpeechVoices];
        }
        NSArray<AVSpeechSynthesisVoice *> *voices = [AVSpeechSynthesisVoice speechVoices];
        NSMutableArray *items = [NSMutableArray arrayWithCapacity:voices.count];

        for (AVSpeechSynthesisVoice *v in voices) {
            NSString *identifier = v.identifier ?: @"";
            NSString *name = v.name ?: identifier;
            NSString *lang = v.language ?: @"";
            if (identifier.length == 0) {
                continue;
            }
            BOOL isProvider = ![identifier hasPrefix:@"com.apple."];
            [items addObject:@{
                @"id": identifier,
                @"name": name,
                @"lang": lang,
                @"quality": qualityString(v.quality),
                @"provider": @(isProvider),
            }];
        }

        NSError *err = nil;
        NSData *jsonData = [NSJSONSerialization dataWithJSONObject:items options:0 error:&err];
        if (jsonData == nil || err != nil) {
            return strdup("[]");
        }
        char *out = (char *)malloc(jsonData.length + 1);
        if (out == NULL) {
            return NULL;
        }
        memcpy(out, jsonData.bytes, jsonData.length);
        out[jsonData.length] = '\0';
        return out;
    }
}
