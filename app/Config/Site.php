<?php

namespace Config;

use CodeIgniter\Config\BaseConfig;

/**
 * Company details. Change them HERE only: the header, footer, pages and search-engine data all use these.
 * An empty value ('') hides the thing it belongs to. After a change run "npm run build" and upload.
 */
class Site extends BaseConfig
{
    public array $comp = [
        'name'        => 'National Star Packers and Movers',
        // One line about the business, shown under the home page heading, in the footer and in the top strip.
        'tagline'     => 'House shifting, office relocation, packing and vehicle transport for customers all over India.',
        // Small text above the home page heading, such as the main services: 'Design · Build · Support'.
        'eyebrow'     => 'House shifting · Office relocation · Car and bike transport',
        // The kind of business, for search engines: LocalBusiness, ProfessionalService, Store, Restaurant,
        // MedicalBusiness, EducationalOrganization ... (see schema.org). LocalBusiness fits most.
        'schemaType'  => 'MovingCompany',
        // TODO: put the real numbers here (phone, phoneIntl, whatsapp). These are placeholders.
        'phone'       => '+91 90000 00000',
        'phoneIntl'   => '+919000000000',
        'mail'        => '',
        // A second number, shown beside the first on the contact page and in the footer. Empty hides it.
        'phone2'      => '',
        // Number with country code, digits only. Empty hides the WhatsApp button.
        'whatsapp'    => '919000000000',
        // The message a WhatsApp chat starts with.
        'whatsappText' => 'Hello National Star, I want a quote for shifting.',
        // TODO: full office address. While empty, the address is left out of the pages and search-engine data.
        'address'     => '',
        'address1'    => '',
        'city'        => 'India',
        'state'       => '',
        'postalCode'  => '',
        'country'     => 'IN',
        'startYear'   => '',
        // Used by search engines. Leave empty if you do not publish prices.
        'priceRange'  => '',
        // Figures shown on the home page. Use only real figures; empty hides them.
        'happyClients' => '',
        'googleRating' => '',
        'googleReviewCount' => '',
        // The main search phrase for the business, used in page titles: 'Interior Designer', 'Dental Clinic' ...
        'homeKeyword' => 'Packers and Movers',
        'locale'      => 'en_IN',

        // Social media links, shown in the footer. Put the real link in place of '#', then run: npm run build
        // Delete a line to remove its icon. Links saved in the admin panel take the place of these.
        'social' => [
            ['name' => 'Facebook',  'url' => '#'],
            ['name' => 'Instagram', 'url' => '#'],
            ['name' => 'YouTube',   'url' => '#'],
            ['name' => 'Google',    'url' => '#'],
        ],

        // Offices, one line each: shown in the footer, on /contact-us/ and on /branches/. 'phone' is optional.
        // ['city' => 'Delhi', 'address' => 'Shop 1, Main Road, Delhi 110001', 'phone' => '90000 00000'],
        'branches' => [
            ['city' => 'Guwahati, Assam', 'address' => 'Ambari, Bhikhari Office, near Anath Ashram, Ambari Thana, Guwahati 781025'],
            ['city' => 'Saharsa, Bihar', 'address' => 'Naya Bazar, near Indian Petrol Pump, Saharsa, Bihar 852201'],
        ],

        // States and cities with their own page: /branches/assam/, /city/guwahati/ ... They are listed in this order.
        // To add a city: write its name here and its text in content/cities/<name>.md (small letters, "-" for a space),
        // then run: php spark app seed, and npm run build. A new state also needs content/pages/location-<state>.md.
        'locations' => [
            'Assam' => ['Guwahati', 'Bongaigaon', 'Dhubri', 'Dibrugarh', 'Diphu', 'Goalpara', 'Jorhat', 'Karimganj', 'Lumding',
                'Nagaon', 'North Lakhimpur', 'Silchar', 'Sivasagar', 'Tezpur', 'Tinsukia'],
            'Bihar' => ['Saharsa', 'Patna', 'Begusarai', 'Bhagalpur', 'Darbhanga', 'Gaya', 'Katihar', 'Madhepura', 'Muzaffarpur',
                'Purnia', 'Samastipur', 'Supaul'],
        ],

        // Top menu
        'nav' => [
            ['label' => 'About us', 'href' => '/about-us/'],
            ['label' => 'Services', 'href' => '/services/'],
            ['label' => 'Branches', 'href' => '/branches/'],
            ['label' => 'How it works', 'href' => '/how-it-works/'],
            ['label' => 'Gallery', 'href' => '/gallery/'],
            ['label' => 'Blog', 'href' => '/blog/'],
            ['label' => 'Contact', 'href' => '/contact-us/'],
        ],
        // Footer links
        'footerLinks' => [
            ['label' => 'Why choose us', 'href' => '/why-choose-us/'],
            ['label' => 'How it works', 'href' => '/how-it-works/'],
            ['label' => 'Reviews', 'href' => '/reviews/'],
            ['label' => 'Photo gallery', 'href' => '/gallery/'],
            ['label' => 'Blog', 'href' => '/blog/'],
            ['label' => 'FAQs', 'href' => '/faqs/'],
            ['label' => 'Privacy policy', 'href' => '/privacy-policy/'],
            ['label' => 'Terms and conditions', 'href' => '/terms-and-conditions/'],
        ],
        // Shown on /video-gallery/: ['id' => 'the part after v= in a YouTube address', 'title' => '...']
        'youtubeVideos' => [],
        // Pages made from content/pages/<name>.md and shown at /<name>/. Add a file there and its name here.
        'contentPages' => ['why-choose-us', 'how-it-works', 'faqs', 'privacy-policy', 'terms-and-conditions'],
    ];
}
