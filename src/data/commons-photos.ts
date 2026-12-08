import type { PlacePhoto } from "@/types/place";

/**
 * Freely licensed Wikimedia Commons photos for the offline demo catalogue, chosen from the
 * "San Diego 82 Places Photo Source Catalog" Wikimedia links. Each file was checked by eye to show
 * the named place; author, license and file page are shown wherever the photo appears.
 * Images are resized copies (1600 px) in public/places/<id>/. Full credits: docs/photo-credits.md.
 * Places with no verified free photo are left without one (the UI shows the no-photo state).
 */
const C = (src: string, alt: string, author: string, page: string, license: string, licenseUrl: string | undefined, width: number, height: number): PlacePhoto => ({
  src,
  alt,
  width,
  height,
  attributions: [{ displayName: author, uri: page }],
  license: { name: license, uri: licenseUrl },
  source: "commons",
});

export const COMMONS_PHOTOS: Record<string, PlacePhoto[]> = {
  "la-jolla-cove": [
    C("/places/la-jolla-cove/1.jpg", "La Jolla Cove 2020", "Mollymcc", "https://commons.wikimedia.org/wiki/File:La_Jolla_Cove_2020.jpg", "CC0", "http://creativecommons.org/publicdomain/zero/1.0/deed.en", 1600, 1200),
    C("/places/la-jolla-cove/2.jpg", "La Jolla Cove from the south", "Invertzoo", "https://commons.wikimedia.org/wiki/File:La_Jolla_Cove_from_the_south.JPG", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1150),
    C("/places/la-jolla-cove/3.jpg", "California sea lion in La Jolla", "Rhododendrites", "https://commons.wikimedia.org/wiki/File:California_sea_lion_in_La_Jolla_(70568).jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 1239),
  ],
  "sunset-cliffs": [
    C("/places/sunset-cliffs/1.jpg", "Sunset Cliffs, San Diego", "Saltytog", "https://commons.wikimedia.org/wiki/File:Sunset_Cliffs,_San_Diego.jpg", "CC BY 4.0", "https://creativecommons.org/licenses/by/4.0", 1600, 1067),
    C("/places/sunset-cliffs/2.jpg", "Sunset Cliffs in San Diego, California", "Redideo", "https://commons.wikimedia.org/wiki/File:Sunset_Cliffs_in_San_Diego,_California.jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 900),
    C("/places/sunset-cliffs/3.jpg", "People at Sunset Cliffs Natural Park San Diego 2013", "Tuxyso", "https://commons.wikimedia.org/wiki/File:People_at_Sunset_Cliffs_Natural_Park_San_Diego_2013.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 974),
  ],
  "seaport-village": [
    C("/places/seaport-village/1.jpg", "Seaport Village JRG", "Jonathan Goetz", "https://commons.wikimedia.org/wiki/File:Seaport_Village_JRG.jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 900),
    C("/places/seaport-village/2.jpg", "Seaport village San Diego", "Misaochan", "https://commons.wikimedia.org/wiki/File:Seaport_village_San_Diego.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1200),
    C("/places/seaport-village/3.jpg", "Seaport village and coronado seen from the deck of the midway", "Jon Sullivan", "https://commons.wikimedia.org/wiki/File:Seaport_village_and_coronado_seen_from_the_deck_of_the_midway.jpg", "Public domain", undefined, 1600, 1200),
  ],
  "la-jolla-shores": [
    C("/places/la-jolla-shores/1.jpg", "North along La Jolla Shores beach, Apr 11", "An Errant Knight", "https://commons.wikimedia.org/wiki/File:North_along_La_Jolla_Shores_beach,_Apr_11.jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 1200),
    C("/places/la-jolla-shores/2.jpg", "La Jolla Shores view", "Dirk Hansen", "https://commons.wikimedia.org/wiki/File:La_Jolla_Shores_view.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1104),
  ],
  "pacific-beach": [
    C("/places/pacific-beach/1.jpg", "Crystal Pier", "Dirk Hansen", "https://commons.wikimedia.org/wiki/File:Crystal_Pier.jpg", "CC BY 2.0", "https://creativecommons.org/licenses/by/2.0", 1600, 753),
    C("/places/pacific-beach/2.jpg", "Crystal Pier - San Diego Pacific Beach", "Hombre del rio", "https://commons.wikimedia.org/wiki/File:Crystal_Pier_-_San_Diego_Pacific_Beach.JPG", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 1193),
    C("/places/pacific-beach/3.jpg", "Pacific Beach Crystal Pier Sunset 01", "Dirk Hansen", "https://commons.wikimedia.org/wiki/File:Pacific_Beach_Crystal_Pier_Sunset_01.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1063),
  ],
  "ocean-beach-pier": [
    C("/places/ocean-beach-pier/1.jpg", "Pier on Ocean Beach - panoramio", "Alen Ištoković", "https://commons.wikimedia.org/wiki/File:Pier_on_Ocean_Beach_-_panoramio.jpg", "CC BY 3.0", "https://creativecommons.org/licenses/by/3.0", 1600, 1200),
    C("/places/ocean-beach-pier/2.jpg", "Big surf hits Ocean Beach, California - panoramio", "Bengt Nyman", "https://commons.wikimedia.org/wiki/File:Big_surf_hits_Ocean_Beach,_California_-_panoramio.jpg", "CC BY 3.0", "https://creativecommons.org/licenses/by/3.0", 1600, 1332),
    C("/places/ocean-beach-pier/3.jpg", "Ocean Beach, San Diego, CA, USA - panoramio - rvd5star", "rvd5star", "https://commons.wikimedia.org/wiki/File:Ocean_Beach,_San_Diego,_CA,_USA_-_panoramio_-_rvd5star.jpg", "CC BY 3.0", "https://creativecommons.org/licenses/by/3.0", 1600, 1067),
  ],
  "coronado-beach": [
    C("/places/coronado-beach/1.jpg", "Coronado Beach 2018", "Antony-22", "https://commons.wikimedia.org/wiki/File:Coronado_Beach_2018.jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 1200),
    C("/places/coronado-beach/2.jpg", "Coronado Beach At Night", "Shitij Bhargava", "https://commons.wikimedia.org/wiki/File:Coronado_Beach_At_Night_(119298651).jpeg", "CC BY 3.0", "https://creativecommons.org/licenses/by/3.0", 1600, 534),
  ],
  "torrey-pines": [
    C("/places/torrey-pines/1.jpg", "Overlooking the steep Torrey Sandstone cliffs of Torrey Pines State Natural Resever and Black's Beach below", "Stch2022", "https://commons.wikimedia.org/wiki/File:Overlooking_the_steep_Torrey_Sandstone_cliffs_of_Torrey_Pines_State_Natural_Resever_and_Black%27s_Beach_below.jpg", "CC0", "http://creativecommons.org/publicdomain/zero/1.0/deed.en", 1600, 1200),
    C("/places/torrey-pines/2.jpg", "Torrey Pines State Reserve", "Jpt004", "https://commons.wikimedia.org/wiki/File:Torrey_Pines_State_Reserve.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1200),
    C("/places/torrey-pines/3.jpg", "Wind-shaped Torrey pine on a bluff above the beach, Torrey Pines State Natural Reserve, California", "Z3lvs", "https://commons.wikimedia.org/wiki/File:Wind-shaped_Torrey_pine_on_a_bluff_above_the_beach,_Torrey_Pines_State_Natural_Reserve,_California.jpg", "CC0", "http://creativecommons.org/publicdomain/zero/1.0/deed.en", 1600, 1200),
  ],
  "mount-soledad": [
    C("/places/mount-soledad/1.jpg", "2019 Mt. Soledad National Veterans Memorial at dusk 1", "Beyond My Ken", "https://commons.wikimedia.org/wiki/File:2019_Mt._Soledad_National_Veterans_Memorial_at_dusk_1.jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 1029),
    C("/places/mount-soledad/2.jpg", "Mount Soledad Cross - panoramio", "FishSpeaker", "https://commons.wikimedia.org/wiki/File:Mount_Soledad_Cross_-_panoramio.jpg", "CC BY 3.0", "https://creativecommons.org/licenses/by/3.0", 1600, 1067),
    C("/places/mount-soledad/3.jpg", "Mount Soledad Park and Memorial Cross (night1)", "DYee1981", "https://commons.wikimedia.org/wiki/File:Mount_Soledad_Park_and_Memorial_Cross_(night1).jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 1067),
  ],
  "cabrillo": [
    C("/places/cabrillo/1.jpg", "Cabrillo National Monument View", "Visitor7", "https://commons.wikimedia.org/wiki/File:Cabrillo_National_Monument_View.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1067),
    C("/places/cabrillo/2.jpg", "Cabrillo National Monument Visitor Center", "Bernard Gagnon", "https://commons.wikimedia.org/wiki/File:Cabrillo_National_Monument_Visitor_Center.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1180),
    C("/places/cabrillo/3.jpg", "Cabrillo National Monument Entrance", "Visitor7", "https://commons.wikimedia.org/wiki/File:Cabrillo_National_Monument_Entrance.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1066),
  ],
  "shelter-island": [
    C("/places/shelter-island/1.jpg", "Shelter Island Marina San Diego", "Weedwhacker128", "https://commons.wikimedia.org/wiki/File:Shelter_Island_Marina_San_Diego.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 490),
    C("/places/shelter-island/2.jpg", "Shelter Island - panoramio", "taeoakley", "https://commons.wikimedia.org/wiki/File:Shelter_Island_-_panoramio.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1200),
  ],
  "gaslamp": [
    C("/places/gaslamp/1.jpg", "Gaslamp Quarter 01", "Bernard Gagnon", "https://commons.wikimedia.org/wiki/File:Gaslamp_Quarter_01.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 966),
    C("/places/gaslamp/2.jpg", "Gaslamp Quarter 02", "Bernard Gagnon", "https://commons.wikimedia.org/wiki/File:Gaslamp_Quarter_02.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 975),
    C("/places/gaslamp/3.jpg", "Ghirardelli at the Gaslamp Quarter in San Diego at night", "Frank Schulenburg", "https://commons.wikimedia.org/wiki/File:Ghirardelli_at_the_Gaslamp_Quarter_in_San_Diego_at_night.jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 1600),
  ],
  "fashion-valley": [
    C("/places/fashion-valley/1.jpg", "Mission Valley West, San Diego, CA, USA - panoramio", "Roman Eugeniusz", "https://commons.wikimedia.org/wiki/File:Mission_Valley_West,_San_Diego,_CA,_USA_-_panoramio_(7).jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1184),
    C("/places/fashion-valley/2.jpg", "Mission Valley West, San Diego, CA, USA - panoramio", "Roman Eugeniusz", "https://commons.wikimedia.org/wiki/File:Mission_Valley_West,_San_Diego,_CA,_USA_-_panoramio_(8).jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1194),
  ],
  "balboa-park": [
    C("/places/balboa-park/1.jpg", "Balboa Park Botanical Building 01", "Bernard Gagnon", "https://commons.wikimedia.org/wiki/File:Balboa_Park_Botanical_Building_01.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1072),
    C("/places/balboa-park/2.jpg", "California Tower seen from the Alcazar Garden, Balboa Park, San Diego, California", "Christian David", "https://commons.wikimedia.org/wiki/File:California_Tower_seen_from_the_Alcazar_Garden,_Balboa_Park,_San_Diego,_California.jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 1280),
    C("/places/balboa-park/3.jpg", "Statue of El Cid Campeador against the sky, Balboa Park, San Diego, California", "Christian David", "https://commons.wikimedia.org/wiki/File:Statue_of_El_Cid_Campeador_against_the_sky,_Balboa_Park,_San_Diego,_California.jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 1200),
  ],
  "old-town": [
    C("/places/old-town/1.jpg", "Old Town San Diego State Historical Park 002 Racine & Laramie store, on San Diego Avenue Front", "Bignoisybird", "https://commons.wikimedia.org/wiki/File:Old_Town_San_Diego_State_Historical_Park_002_Racine_%26_Laramie_store,_on_San_Diego_Avenue_Front.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 902),
    C("/places/old-town/2.jpg", "Old Town San Diego State Historical Park 001", "Bignoisybird", "https://commons.wikimedia.org/wiki/File:Old_Town_San_Diego_State_Historical_Park_001.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1200),
    C("/places/old-town/3.jpg", "San Diego (California, USA), Old Town -- 2012 -- 5547", "Dietmar Rabich", "https://commons.wikimedia.org/wiki/File:San_Diego_(California,_USA),_Old_Town_--_2012_--_5547.jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 1067),
  ],
  "uss-midway": [
    C("/places/uss-midway/1.jpg", "San Diego (California, USA), USS Midway Museum -- 2012 -- 5368", "Dietmar Rabich", "https://commons.wikimedia.org/wiki/File:San_Diego_(California,_USA),_USS_Midway_Museum_--_2012_--_5368.jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 654),
    C("/places/uss-midway/2.jpg", "San Diego (California, USA), USS Midway Museum -- 2012 -- 5365", "Dietmar Rabich", "https://commons.wikimedia.org/wiki/File:San_Diego_(California,_USA),_USS_Midway_Museum_--_2012_--_5365.jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 1200),
    C("/places/uss-midway/3.jpg", "USS Midway Museum 2022 26", "Issac I Navarro", "https://commons.wikimedia.org/wiki/File:USS_Midway_Museum_2022_26.jpg", "CC BY 4.0", "https://creativecommons.org/licenses/by/4.0", 1600, 1200),
  ],
  "san-airport": [
    C("/places/san-airport/1.jpg", "San Diego International Airport Terminal 2, upper-deck departures curb", "GrapefruitSculpin", "https://commons.wikimedia.org/wiki/File:San_Diego_International_Airport_(KSAN)_Terminal_2_(upper_deck)_-_August_2018.jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 1200),
    C("/places/san-airport/2.jpg", "San Diego International Airport Terminal 2 hall", "Missvain", "https://commons.wikimedia.org/wiki/File:San_Diego_International_Airport_Terminal_2_-_June_2025_-_Sarah_Stierch.jpg", "CC0", "http://creativecommons.org/publicdomain/zero/1.0/deed.en", 1600, 1200),
  ],
  "childrens-pool": [
    C("/places/childrens-pool/1.jpg", "Children’s Pool, La Jolla: the seawall beach with resting seals", "microsome", "https://commons.wikimedia.org/wiki/File:LaJolla_childrenspool.JPG", "CC BY-SA 3.0", "http://creativecommons.org/licenses/by-sa/3.0/", 1600, 1200),
    C("/places/childrens-pool/2.jpg", "Children’s Pool La Jolla from above", "Matt Howard thematthoward", "https://commons.wikimedia.org/wiki/File:Children%27s_Pool_La_Jolla,_San_Diego,_United_States_(Unsplash).jpg", "CC0", "http://creativecommons.org/publicdomain/zero/1.0/deed.en", 1600, 899),
    C("/places/childrens-pool/3.jpg", "Seals on the beach at Children’s Pool", "Alistair Cunningham", "https://commons.wikimedia.org/wiki/File:Seals_-_panoramio.jpg", "CC BY 3.0", "https://creativecommons.org/licenses/by/3.0", 1600, 1200),
  ],
  "liberty-station": [
    C("/places/liberty-station/1.jpg", "Liberty Public Market sign at night", "Nehrams2020", "https://commons.wikimedia.org/wiki/File:LPMSignJan2017.JPG", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1200),
    C("/places/liberty-station/2.jpg", "Liberty Station, San Diego", "Alan Islas", "https://commons.wikimedia.org/wiki/File:Liberty_Station,_San_Diego.jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 1600, 1200),
  ],
  "san-diego-zoo": [
    C("/places/san-diego-zoo/1.jpg", "San Diego Zoo entrance", "Roman Eugeniusz", "https://commons.wikimedia.org/wiki/File:Balboa_Park,_San_Diego,_CA,_USA_-_panoramio_(321).jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1055),
    C("/places/san-diego-zoo/2.jpg", "San Diego Zoo sign", "Roman Eugeniusz", "https://commons.wikimedia.org/wiki/File:Balboa_Park,_San_Diego,_CA,_USA_-_panoramio_(264).jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1054),
    C("/places/san-diego-zoo/3.jpg", "African bush elephant in San Diego Zoo", "Bernard Gagnon", "https://commons.wikimedia.org/wiki/File:African_bush_elephant_in_San_Diego_Zoo.jpg", "CC BY-SA 3.0", "https://creativecommons.org/licenses/by-sa/3.0", 1600, 1125),
  ],
  "bird-rock-coffee": [
    C("/places/bird-rock-coffee/1.jpg", "Bird Rock Coffee Roasters storefront, La Jolla", "Jennifer", "https://commons.wikimedia.org/wiki/File:Bird_Rock_Cafe.jpg", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0", 750, 488),
  ],
};
